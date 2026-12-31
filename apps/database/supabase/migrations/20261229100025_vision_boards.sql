-- Vision boards of a personal workspace. The server reads and writes them through
-- the functions below, after it has checked the session. Every function checks the
-- owner again, in the same transaction as the read or write.
--
-- The two foreign keys lock public.workspaces and auth.users for a moment, so apply
-- this in a quiet hour. No existing row is read or changed.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table private.vision_boards (
  ws_id uuid not null references public.workspaces (id) on delete cascade,
  -- Made by the app, so the same request twice names the same board.
  id uuid not null,
  -- Deleting an account leaves its row in public.users, so the key goes to auth.users.
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) <= 120),
  -- As the app wrote it. The server reads it before it is kept.
  content text not null check (char_length(content) <= 1000000),
  format smallint not null check (format in (1, 2)),
  revision integer not null default 1 check (revision >= 1),
  created_at timestamptz,
  changed_at timestamptz,
  stored_at timestamptz not null default now(),
  trashed_at timestamptz,
  erased_at timestamptz,
  -- The step that led to this revision, so its repetition is known as one.
  last_step text check (last_step in ('trash', 'restore', 'erase')),
  last_from integer,
  primary key (ws_id, id),
  check ((last_step is null) = (last_from is null)),
  check (erased_at is null or trashed_at is not null),
  -- An erased board keeps its ID, so that an old request can't bring it back.
  check (erased_at is null or (
    title = '' and content = '' and created_at is null and changed_at is null
  ))
);

create table private.vision_photos (
  ws_id uuid not null references public.workspaces (id) on delete cascade,
  -- Made from the bytes.
  id uuid not null,
  owner_id uuid not null references auth.users (id) on delete cascade,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  size integer not null check (size between 1 and 450000),
  width integer not null check (width between 1 and 1600),
  height integer not null check (height between 1 and 1600),
  -- One name for each attempt.
  object_key text not null unique,
  state text not null default 'waiting' check (state in ('waiting', 'stored')),
  created_at timestamptz not null default now(),
  -- Since when no board has it. Null while a board has it.
  unused_since timestamptz default now(),
  primary key (ws_id, id),
  check (object_key ~ ('^' || ws_id::text || '/\.tuturuuu/vision/' || id::text || '-[0-9a-f]{32}\.webp$'))
);
create index vision_photos_unused_idx on private.vision_photos (unused_since)
  where unused_since is not null;
create index vision_boards_trashed_idx on private.vision_boards (trashed_at)
  where trashed_at is not null and erased_at is null;
create index vision_boards_owner_idx on private.vision_boards (owner_id);
create index vision_photos_owner_idx on private.vision_photos (owner_id);

create table private.vision_board_photos (
  ws_id uuid not null,
  board_id uuid not null,
  photo_id uuid not null,
  primary key (ws_id, board_id, photo_id),
  foreign key (ws_id, board_id) references private.vision_boards (ws_id, id) on delete cascade,
  -- A photo that a board has can't be deleted. Checked at the end, when a workspace takes both along.
  foreign key (ws_id, photo_id) references private.vision_photos (ws_id, id)
    on delete no action deferrable initially deferred
);
create index vision_board_photos_photo_idx on private.vision_board_photos (ws_id, photo_id);

-- Files to remove. It stays when the workspace is deleted, so it has no foreign key.
create table private.vision_photo_removals (
  object_key text primary key check (
    object_key ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/\.tuturuuu/vision/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9a-f]{32}\.webp$'
  ),
  -- Longer than an upload may take: a file that arrives late is removed too.
  not_before timestamptz not null default now() + interval '1 hour',
  claimed_until timestamptz,
  attempts integer not null default 0
);
create index vision_photo_removals_due_idx on private.vision_photo_removals (not_before);

alter table private.vision_boards enable row level security;
alter table private.vision_photos enable row level security;
alter table private.vision_board_photos enable row level security;
alter table private.vision_photo_removals enable row level security;
revoke all on private.vision_boards, private.vision_photos, private.vision_board_photos,
  private.vision_photo_removals from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on private.vision_boards, private.vision_photos,
  private.vision_board_photos, private.vision_photo_removals to service_role;

-- Each photo row that goes, or gets the file of a newer attempt, leaves its file to
-- the clean-up. Rows also go by cascade, when the caller has no right to this list.
create function private.vision_queue_removal()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  insert into private.vision_photo_removals (object_key) values (old.object_key)
  on conflict (object_key) do nothing;
  return null;
end;
$$;
revoke all on function private.vision_queue_removal()
  from public, anon, authenticated, authenticator, service_role;
create trigger vision_photo_deleted after delete on private.vision_photos
  for each row execute function private.vision_queue_removal();
create trigger vision_photo_replaced after update of object_key on private.vision_photos
  for each row when (old.object_key is distinct from new.object_key)
  execute function private.vision_queue_removal();

-- Whether this is the personal workspace of this person. A write also holds the row,
-- so the owner can't change before it ends, and takes its turn within the workspace.
create function private.vision_is_owner(p_ws_id uuid, p_actor uuid, p_write boolean)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_ws_id is null or p_actor is null then
    return false;
  end if;
  if p_write then
    perform pg_advisory_xact_lock(hashtextextended('vision:' || p_ws_id::text, 0));
    perform 1 from public.workspaces w
    where w.id = p_ws_id and w.personal is true and w.creator_id = p_actor
    for share;
  else
    perform 1 from public.workspaces w
    where w.id = p_ws_id and w.personal is true and w.creator_id = p_actor;
  end if;
  return found;
end;
$$;

-- What is taken and what is free. A workspace that keeps its files with another
-- provider has them counted by the caller. The photos are always in this bucket.
create function private.vision_usage(p_ws_id uuid, p_elsewhere bigint)
returns table (storage_limit bigint, used bigint, photo_bytes bigint, boards bigint, content_bytes bigint)
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  with photos as (
    select coalesce(sum(p.size), 0)::bigint as bytes
    from private.vision_photos p where p.ws_id = p_ws_id
  ), files as (
    select coalesce(sum((o.metadata ->> 'size')::bigint), 0)::bigint as bytes
    from storage.objects o
    where o.bucket_id = 'workspaces'
      and o.name like p_ws_id::text || '/%'
      and o.name not like p_ws_id::text || '/.tuturuuu/vision/%'
  ), kept as (
    select count(*) as boards,
      coalesce(sum(octet_length(b.title) + octet_length(b.content)), 0)::bigint as bytes
    from private.vision_boards b where b.ws_id = p_ws_id and b.erased_at is null
  )
  select public.get_workspace_storage_limit(p_ws_id),
    case when p_elsewhere is null then files.bytes else greatest(p_elsewhere, 0) end + photos.bytes,
    photos.bytes, kept.boards, kept.bytes
  from photos, files, kept;
$$;

create function private.vision_room(p_ws_id uuid, p_actor uuid, p_elsewhere bigint)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_usage record;
begin
  if not private.vision_is_owner(p_ws_id, p_actor, false) then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into strict v_usage from private.vision_usage(p_ws_id, p_elsewhere);
  return jsonb_build_object(
    'status', 'ok',
    'free_bytes', greatest(v_usage.storage_limit - v_usage.used, 0),
    'photo_bytes', greatest(least(
      v_usage.storage_limit - v_usage.used, 100000000 - v_usage.photo_bytes), 0),
    'boards', greatest(200 - v_usage.boards, 0),
    'content_bytes', greatest(20000000 - v_usage.content_bytes, 0)
  );
end;
$$;

-- What the app may know of a board.
create function private.vision_board_json(p_board private.vision_boards, p_full boolean)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'id', p_board.id, 'title', p_board.title, 'format', p_board.format,
    'revision', p_board.revision, 'created_at', p_board.created_at,
    'changed_at', p_board.changed_at, 'trashed_at', p_board.trashed_at,
    'photos', coalesce((
      select jsonb_agg(l.photo_id order by l.photo_id)
      from private.vision_board_photos l
      where l.ws_id = p_board.ws_id and l.board_id = p_board.id
    ), '[]'::jsonb)
  ) || case when p_full then jsonb_build_object('content', p_board.content) else '{}'::jsonb end;
$$;

create function private.vision_list_boards(p_ws_id uuid, p_actor uuid, p_after uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if not private.vision_is_owner(p_ws_id, p_actor, false) then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'boards', coalesce((
    select jsonb_agg(private.vision_board_json(page, false) order by page.id)
    from (
      select b.* from private.vision_boards b
      where b.ws_id = p_ws_id and b.owner_id = p_actor and b.erased_at is null
        and (p_after is null or b.id > p_after)
      order by b.id limit 50
    ) page
  ), '[]'::jsonb));
end;
$$;

create function private.vision_read_board(p_ws_id uuid, p_actor uuid, p_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_board private.vision_boards%rowtype;
begin
  if private.vision_is_owner(p_ws_id, p_actor, false) then
    select * into v_board from private.vision_boards b
    where b.ws_id = p_ws_id and b.id = p_id and b.owner_id = p_actor;
  end if;
  if v_board.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_board.erased_at is not null then
    return jsonb_build_object('status', 'erased');
  end if;
  return jsonb_build_object('status', 'ok', 'board', private.vision_board_json(v_board, true));
end;
$$;

-- Notes on the photos of these IDs whether a board still has them.
create function private.vision_mark_unused(p_ws_id uuid, p_photos uuid[])
returns void
language sql
security invoker
set search_path = pg_catalog, pg_temp
as $$
  update private.vision_photos p
  set unused_since = case when exists (
    select 1 from private.vision_board_photos l where l.ws_id = p.ws_id and l.photo_id = p.id
  ) then null else coalesce(p.unused_since, now()) end
  where p.ws_id = p_ws_id and p.id = any(p_photos);
$$;

-- Creates a board without p_revision, and saves a change with it. p_photos comes from
-- the server's own reading of the content, never from the request.
create function private.vision_put_board(
  p_ws_id uuid,
  p_actor uuid,
  p_id uuid,
  p_title text,
  p_content text,
  p_format smallint,
  p_photos uuid[],
  p_created_at timestamptz,
  p_changed_at timestamptz,
  p_revision integer
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_board private.vision_boards%rowtype;
  v_usage record;
  v_missing jsonb;
  v_had uuid[];
begin
  if p_id is null or p_photos is null or cardinality(p_photos) > 60 then
    raise exception 'Invalid vision board' using errcode = '22023';
  end if;
  if not private.vision_is_owner(p_ws_id, p_actor, true) then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into v_board from private.vision_boards b
  where b.ws_id = p_ws_id and b.id = p_id for update;
  if v_board.id is null and p_revision is not null
    or v_board.owner_id is distinct from p_actor and v_board.id is not null then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_board.erased_at is not null then
    return jsonb_build_object('status', 'erased');
  end if;
  if v_board.trashed_at is not null then
    return jsonb_build_object('status', 'in_trash', 'revision', v_board.revision);
  end if;
  if v_board.id is not null then
    -- Also when only the first answer was lost.
    if v_board.title = p_title and v_board.content = p_content
      and (p_revision is null or p_revision in (v_board.revision, v_board.revision - 1)) then
      return jsonb_build_object('status', 'ok', 'board', private.vision_board_json(v_board, false));
    end if;
    if p_revision is null then
      return jsonb_build_object('status', 'different', 'revision', v_board.revision);
    end if;
    if p_revision <> v_board.revision then
      return jsonb_build_object('status', 'newer', 'revision', v_board.revision);
    end if;
    -- An older app must not write over what it can't show.
    if p_format < v_board.format then
      return jsonb_build_object('status', 'newer', 'revision', v_board.revision);
    end if;
  end if;

  select jsonb_agg(wanted.id order by wanted.id) into v_missing
  from (select distinct unnest(p_photos) as id) wanted
  where not exists (
    select 1 from private.vision_photos p
    where p.ws_id = p_ws_id and p.id = wanted.id and p.owner_id = p_actor and p.state = 'stored'
  );
  if v_missing is not null then
    return jsonb_build_object('status', 'photos_missing', 'photos', v_missing);
  end if;

  select count(*) filter (where b.erased_at is null) as boards, count(*) as ids,
    coalesce(sum(octet_length(b.title) + octet_length(b.content)), 0)::bigint as bytes
  into strict v_usage
  from private.vision_boards b where b.ws_id = p_ws_id and b.id <> p_id;
  if v_usage.boards >= 200 or v_usage.ids >= 10000
    or v_usage.bytes + octet_length(p_title) + octet_length(p_content) > 20000000 then
    return jsonb_build_object('status', 'full');
  end if;

  insert into private.vision_boards as b (
    ws_id, id, owner_id, title, content, format, created_at, changed_at
  ) values (
    p_ws_id, p_id, p_actor, p_title, p_content, p_format, p_created_at, p_changed_at
  )
  on conflict (ws_id, id) do update set
    title = excluded.title, content = excluded.content, format = excluded.format,
    changed_at = excluded.changed_at, stored_at = now(), revision = b.revision + 1,
    last_step = null, last_from = null
  returning * into strict v_board;

  with gone as (
    delete from private.vision_board_photos l
    where l.ws_id = p_ws_id and l.board_id = p_id and l.photo_id <> all(p_photos)
    returning l.photo_id
  )
  select coalesce(array_agg(photo_id), '{}') into v_had from gone;
  insert into private.vision_board_photos (ws_id, board_id, photo_id)
  select p_ws_id, p_id, wanted.id from (select distinct unnest(p_photos) as id) wanted
  on conflict do nothing;
  perform private.vision_mark_unused(p_ws_id, v_had || p_photos);
  return jsonb_build_object('status', 'ok', 'board', private.vision_board_json(v_board, false));
end;
$$;

-- For good: the content goes, and with it the photos that only this board had.
create function private.vision_erase(p_ws_id uuid, p_id uuid, p_from integer)
returns void
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_had uuid[];
begin
  with gone as (
    delete from private.vision_board_photos l
    where l.ws_id = p_ws_id and l.board_id = p_id
    returning l.photo_id
  )
  select coalesce(array_agg(photo_id), '{}') into v_had from gone;
  delete from private.vision_photos p
  where p.ws_id = p_ws_id and p.id = any(v_had) and not exists (
    select 1 from private.vision_board_photos l where l.ws_id = p.ws_id and l.photo_id = p.id
  );
  update private.vision_boards b set
    title = '', content = '', created_at = null, changed_at = null,
    erased_at = now(), stored_at = now(), revision = b.revision + 1,
    last_step = 'erase', last_from = p_from
  where b.ws_id = p_ws_id and b.id = p_id;
end;
$$;

create function private.vision_step(
  p_ws_id uuid,
  p_actor uuid,
  p_id uuid,
  p_step text,
  p_revision integer
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_board private.vision_boards%rowtype;
begin
  if p_revision is null or p_step is null or p_step not in ('trash', 'restore', 'erase') then
    raise exception 'Invalid vision board step' using errcode = '22023';
  end if;
  if private.vision_is_owner(p_ws_id, p_actor, true) then
    select * into v_board from private.vision_boards b
    where b.ws_id = p_ws_id and b.id = p_id and b.owner_id = p_actor for update;
  end if;
  if v_board.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  -- The same request again, after its answer was lost.
  if v_board.last_step = p_step and v_board.last_from = p_revision then
    return jsonb_build_object('status', 'ok', 'revision', v_board.revision);
  end if;
  if v_board.erased_at is not null then
    return jsonb_build_object('status', 'erased');
  end if;
  if v_board.revision <> p_revision then
    return jsonb_build_object('status', 'newer', 'revision', v_board.revision);
  end if;
  if (p_step = 'trash') = (v_board.trashed_at is not null) then
    return jsonb_build_object('status',
      case when p_step = 'trash' then 'in_trash' else 'not_in_trash' end,
      'revision', v_board.revision);
  end if;
  if p_step = 'erase' then
    perform private.vision_erase(p_ws_id, p_id, p_revision);
  else
    update private.vision_boards b set
      trashed_at = case when p_step = 'trash' then now() end,
      stored_at = now(), revision = b.revision + 1, last_step = p_step, last_from = p_revision
    where b.ws_id = p_ws_id and b.id = p_id;
  end if;
  return jsonb_build_object('status', 'ok', 'revision', p_revision + 1);
end;
$$;

-- Counts a photo and gives its attempt a name, in one step, so uploads at the same
-- time can't pass the limit together.
create function private.vision_reserve_photo(
  p_ws_id uuid,
  p_actor uuid,
  p_id uuid,
  p_sha256 text,
  p_size integer,
  p_width integer,
  p_height integer,
  p_object_key text,
  p_elsewhere bigint
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_photo private.vision_photos%rowtype;
  v_usage record;
begin
  if not private.vision_is_owner(p_ws_id, p_actor, true) then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into v_photo from private.vision_photos p
  where p.ws_id = p_ws_id and p.id = p_id for update;
  if v_photo.id is not null then
    if v_photo.owner_id is distinct from p_actor then
      return jsonb_build_object('status', 'not_found');
    end if;
    if v_photo.sha256 is distinct from p_sha256 or v_photo.size is distinct from p_size then
      return jsonb_build_object('status', 'different');
    end if;
    if v_photo.state = 'stored' then
      -- Counted from now, so it isn't cleaned up between this answer and the board.
      update private.vision_photos p set unused_since = now()
      where p.ws_id = p_ws_id and p.id = p_id and p.unused_since is not null;
      return jsonb_build_object('status', 'stored');
    end if;
  else
    select * into strict v_usage from private.vision_usage(p_ws_id, p_elsewhere);
    if v_usage.used + p_size > v_usage.storage_limit
      or v_usage.photo_bytes + p_size > 100000000 then
      return jsonb_build_object('status', 'full');
    end if;
  end if;
  insert into private.vision_photos as p (
    ws_id, id, owner_id, sha256, size, width, height, object_key
  ) values (
    p_ws_id, p_id, p_actor, p_sha256, p_size, p_width, p_height, p_object_key
  )
  on conflict (ws_id, id) do update set
    object_key = excluded.object_key, unused_since = now();
  return jsonb_build_object('status', 'waiting');
end;
$$;

-- Ends one attempt. Its file counts only if the row still names it. Otherwise the file
-- is left to the clean-up, also when the workspace is gone in the meantime.
create function private.vision_finish_photo(p_object_key text, p_is_there boolean)
returns text
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_is_there then
    update private.vision_photos p set state = 'stored', unused_since = coalesce(p.unused_since, now())
    where p.object_key = p_object_key and p.state = 'waiting';
    if found then
      return 'stored';
    end if;
  else
    delete from private.vision_photos p
    where p.object_key = p_object_key and p.state = 'waiting';
  end if;
  -- A file that is kept must never get onto the list.
  perform 1 from private.vision_photos p where p.object_key = p_object_key;
  if found then
    return 'stored';
  end if;
  insert into private.vision_photo_removals as r (object_key) values (p_object_key)
  on conflict (object_key) do update set
    not_before = greatest(r.not_before, excluded.not_before), claimed_until = null, attempts = 0;
  return 'lost';
end;
$$;

create function private.vision_read_photo(p_ws_id uuid, p_actor uuid, p_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_photo private.vision_photos%rowtype;
begin
  if private.vision_is_owner(p_ws_id, p_actor, false) then
    select * into v_photo from private.vision_photos p
    where p.ws_id = p_ws_id and p.id = p_id and p.owner_id = p_actor and p.state = 'stored';
  end if;
  if v_photo.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'object_key', v_photo.object_key,
    'sha256', v_photo.sha256, 'size', v_photo.size);
end;
$$;

-- One round of the clean-up: boards after 30 days in the trash, photos after 7 days
-- without a board, and then the names of files to remove. A workspace whose turn is
-- taken is left for the next round.
create function private.vision_claim_removals()
returns table (object_key text)
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
set statement_timeout = '20s'
as $$
#variable_conflict use_column
declare
  v_row record;
begin
  for v_row in
    select b.ws_id, b.id from private.vision_boards b
    where b.erased_at is null and b.trashed_at < now() - interval '30 days'
    order by b.trashed_at limit 20
  loop
    continue when not pg_try_advisory_xact_lock(hashtextextended('vision:' || v_row.ws_id::text, 0));
    -- Again, now that nobody else can change it.
    perform private.vision_erase(b.ws_id, b.id, b.revision) from private.vision_boards b
    where b.ws_id = v_row.ws_id and b.id = v_row.id and b.erased_at is null
      and b.trashed_at < now() - interval '30 days';
  end loop;
  for v_row in
    select p.ws_id, p.id from private.vision_photos p
    where p.unused_since < now() - interval '7 days'
    order by p.unused_since limit 100
  loop
    continue when not pg_try_advisory_xact_lock(hashtextextended('vision:' || v_row.ws_id::text, 0));
    delete from private.vision_photos p
    where p.ws_id = v_row.ws_id and p.id = v_row.id
      and p.unused_since < now() - interval '7 days'
      and not exists (
        select 1 from private.vision_board_photos l where l.ws_id = p.ws_id and l.photo_id = p.id
      );
  end loop;

  if exists (
    select 1 from private.vision_photo_removals r
    join private.vision_photos p on p.object_key = r.object_key
  ) then
    raise exception 'A vision photo in use is on the removal list' using errcode = '55000';
  end if;
  -- A file that can't be removed waits longer each time, up to a day, and comes last.
  return query
    update private.vision_photo_removals r
    set claimed_until = now() + least(interval '10 minutes' * 2 ^ least(r.attempts, 8), interval '1 day'),
      attempts = r.attempts + 1
    where r.object_key in (
      select due.object_key from private.vision_photo_removals due
      where due.not_before <= now()
        and (due.claimed_until is null or due.claimed_until < now())
      order by due.attempts, due.not_before limit 50
      for update skip locked
    )
    returning r.object_key;
end;
$$;

create function private.vision_forget_removals(p_object_keys text[])
returns integer
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_count integer;
begin
  -- A name that came back since then has no claim, and its file is removed again.
  delete from private.vision_photo_removals r
  where r.object_key = any(p_object_keys) and r.claimed_until is not null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.vision_is_owner(uuid, uuid, boolean)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_is_owner(uuid, uuid, boolean) to service_role;
revoke all on function private.vision_usage(uuid, bigint)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_usage(uuid, bigint) to service_role;
revoke all on function private.vision_room(uuid, uuid, bigint)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_room(uuid, uuid, bigint) to service_role;
revoke all on function private.vision_board_json(private.vision_boards, boolean)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_board_json(private.vision_boards, boolean) to service_role;
revoke all on function private.vision_list_boards(uuid, uuid, uuid)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_list_boards(uuid, uuid, uuid) to service_role;
revoke all on function private.vision_read_board(uuid, uuid, uuid)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_read_board(uuid, uuid, uuid) to service_role;
revoke all on function private.vision_mark_unused(uuid, uuid[])
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_mark_unused(uuid, uuid[]) to service_role;
revoke all on function private.vision_put_board(uuid, uuid, uuid, text, text, smallint, uuid[], timestamptz, timestamptz, integer)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_put_board(uuid, uuid, uuid, text, text, smallint, uuid[], timestamptz, timestamptz, integer) to service_role;
revoke all on function private.vision_erase(uuid, uuid, integer)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_erase(uuid, uuid, integer) to service_role;
revoke all on function private.vision_step(uuid, uuid, uuid, text, integer)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_step(uuid, uuid, uuid, text, integer) to service_role;
revoke all on function private.vision_reserve_photo(uuid, uuid, uuid, text, integer, integer, integer, text, bigint)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_reserve_photo(uuid, uuid, uuid, text, integer, integer, integer, text, bigint) to service_role;
revoke all on function private.vision_finish_photo(text, boolean)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_finish_photo(text, boolean) to service_role;
revoke all on function private.vision_read_photo(uuid, uuid, uuid)
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_read_photo(uuid, uuid, uuid) to service_role;
revoke all on function private.vision_claim_removals()
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_claim_removals() to service_role;
revoke all on function private.vision_forget_removals(text[])
  from public, anon, authenticated, authenticator, service_role;
grant execute on function private.vision_forget_removals(text[]) to service_role;

commit;
