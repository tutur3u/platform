-- Messages to parents with formatted text, images and a video.
--
-- `body` stays the plain text of a message: lists, searches and apps that do
-- not show formatting read it. `content` holds the formatted text, and is null
-- for a message without formatting. Files are kept in the workspace's storage
-- and listed here; a message names them by ID.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create table private.parent_portal_message_media (
  id uuid primary key,
  partner text not null,
  -- No foreign key: a row is the only record of a stored file, so it stays
  -- until the file is deleted.
  ws_id uuid not null,
  kind text not null check (kind in ('image', 'video')),
  path text not null unique,
  mime text not null,
  size_bytes bigint not null,
  uploaded_by uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  -- Set once the stored file was checked. Only then can a message show it.
  ready_at timestamptz,
  -- Set when the file is about to be deleted. No message can take it any more.
  removing_at timestamptz,
  check (case kind
    when 'image' then size_bytes between 1 and 10485760
      and mime in ('image/jpeg', 'image/png', 'image/webp', 'image/gif')
    else size_bytes between 1 and 104857600
      and mime in ('video/mp4', 'video/quicktime') end)
);
create index parent_portal_message_media_age
  on private.parent_portal_message_media (ws_id, partner, created_at);
alter table private.parent_portal_message_media enable row level security;
revoke all on table private.parent_portal_message_media
  from public, anon, authenticated, service_role;

alter table private.parent_portal_announcements
  add column content jsonb,
  add column media_ids uuid[] not null default '{}';
alter table private.parent_portal_message_drafts
  add column content jsonb,
  add column media_ids uuid[] not null default '{}';

-- The files a message shows. Refuses content that is too long, files of
-- another workspace and more than 10 images or 1 video.
create function private.parent_portal_message_media_ids(
  p_partner text, p_ws_id uuid, p_content jsonb
) returns uuid[]
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  ids uuid[];
  images integer;
  videos integer;
begin
  if p_content is null then return '{}'; end if;
  if jsonb_typeof(p_content) <> 'object' or char_length(p_content::text) > 60000 then
    raise exception 'parent_portal_message_invalid' using errcode = '22023';
  end if;
  ids := array(select (node #>> '{attrs,mediaId}')::uuid
    from jsonb_path_query(p_content, 'strict $.**?(@.type == "media")') node);
  select count(*) filter (where m.kind = 'image'), count(*) filter (where m.kind = 'video')
  into images, videos
  from unnest(ids) i(id) join private.parent_portal_message_media m on m.id = i.id
  where m.partner = p_partner and m.ws_id = p_ws_id
    and m.ready_at is not null and m.removing_at is null;
  if images > 10 or videos > 1 or images + videos <> cardinality(ids) then
    raise exception 'parent_portal_message_invalid' using errcode = '22023';
  end if;
  return array(select distinct i.id from unnest(ids) i(id));
end;
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_message_media_ids(text, uuid, jsonb)
  from public, anon, authenticated, service_role;

-- Files no message and no draft shows.
create function private.parent_portal_unused_media(p_partner text, p_ws_id uuid)
returns setof private.parent_portal_message_media
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select m.* from private.parent_portal_message_media m
  where m.partner = p_partner and m.ws_id = p_ws_id and m.id not in (
    select unnest(a.media_ids) from private.parent_portal_announcements a
    where a.partner = p_partner and a.ws_id = p_ws_id
    union all
    select unnest(d.media_ids) from private.parent_portal_message_drafts d
    where d.partner = p_partner and d.ws_id = p_ws_id)
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_unused_media(text, uuid)
  from public, anon, authenticated, service_role;

-- Records a file before staff upload it. Also names up to 20 files to delete:
-- those no message has shown for two days after they were added.
create function private.staff_parent_portal_start_media(
  p_partner text, p_ws_id uuid, p_actor uuid, p_id uuid,
  p_kind text, p_path text, p_mime text, p_size bigint
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  old jsonb;
begin
  perform private.parent_portal_message_guard(
    p_partner, p_ws_id, p_actor, p_id, false, '{}', '{}');
  if (select count(*) from private.parent_portal_unused_media(p_partner, p_ws_id)) >= 300 then
    raise exception 'parent_portal_media_limit' using errcode = '54000';
  end if;
  with stale as (
    select u.id from private.parent_portal_unused_media(p_partner, p_ws_id) u
    where u.created_at < statement_timestamp() - interval '2 days'
    order by u.created_at, u.id limit 20
  ), marked as (
    update private.parent_portal_message_media m
    set removing_at = coalesce(m.removing_at, statement_timestamp())
    from stale where m.id = stale.id
    returning m.id, m.path
  )
  select jsonb_agg(jsonb_build_object('id', id, 'path', path)) into old from marked;
  insert into private.parent_portal_message_media
    (id, partner, ws_id, kind, path, mime, size_bytes, uploaded_by)
  values (p_id, p_partner, p_ws_id, p_kind, p_path, p_mime, p_size, p_actor);
  return jsonb_build_object('stale', coalesce(old, '[]'::jsonb));
end;
$$;
revoke all on function private.staff_parent_portal_start_media(text, uuid, uuid, uuid, text, text, text, bigint)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_start_media(text,uuid,uuid,uuid,text,text,text,bigint) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_start_media(text, uuid, uuid, uuid, text, text, text, bigint) to service_role;

create function private.staff_parent_portal_read_media(p_partner text, p_ws_id uuid, p_ids uuid[])
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  return jsonb_build_object('media', coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'path', m.path,
      'mime', m.mime, 'size', m.size_bytes, 'ready', m.ready_at is not null) order by m.id)
    from private.parent_portal_message_media m
    where m.partner = p_partner and m.ws_id = p_ws_id and m.id = any(p_ids)
      and m.removing_at is null), '[]'::jsonb));
end;
$$;
revoke all on function private.staff_parent_portal_read_media(text, uuid, uuid[])
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_read_media(text,uuid,uuid[]) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_read_media(text, uuid, uuid[]) to service_role;

-- The stored file was checked: messages can show it.
create function private.staff_parent_portal_finish_media(p_partner text, p_ws_id uuid, p_id uuid)
returns void
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  update private.parent_portal_message_media m
  set ready_at = coalesce(m.ready_at, statement_timestamp())
  where m.id = p_id and m.partner = p_partner and m.ws_id = p_ws_id and m.removing_at is null;
  if not found then
    raise exception 'parent_portal_media_missing' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function private.staff_parent_portal_finish_media(text, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_finish_media(text,uuid,uuid) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_finish_media(text, uuid, uuid) to service_role;

-- The stored files are deleted. Keeps what a message can still show.
create function private.staff_parent_portal_forget_media(p_partner text, p_ws_id uuid, p_ids uuid[])
returns void
language sql security definer
set search_path = pg_catalog, pg_temp
as $$
  delete from private.parent_portal_message_media m
  where m.partner = p_partner and m.ws_id = p_ws_id and m.id = any(p_ids)
    and (m.removing_at is not null or m.ready_at is null)
$$;
revoke all on function private.staff_parent_portal_forget_media(text, uuid, uuid[])
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_forget_media(text,uuid,uuid[]) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_forget_media(text, uuid, uuid[]) to service_role;

-- Saves a draft with its formatted text.
create function private.staff_parent_portal_save_draft_v2(
  p_partner text, p_ws_id uuid, p_actor uuid, p_id uuid, p_revision integer,
  p_title text, p_body text, p_everyone boolean, p_group_ids uuid[], p_parent_ids uuid[], p_content jsonb
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  draft private.parent_portal_message_drafts;
  media uuid[];
begin
  perform private.parent_portal_message_guard(
    p_partner, p_ws_id, p_actor, p_id, p_everyone, p_group_ids, p_parent_ids);
  if p_revision is null or p_title is null or p_body is null
     or char_length(btrim(p_title)) > 120 or char_length(btrim(p_body)) > 2000 then
    raise exception 'parent_portal_message_invalid' using errcode = '22023';
  end if;
  media := private.parent_portal_message_media_ids(p_partner, p_ws_id, p_content);
  if exists (select 1 from private.parent_portal_announcements a
      where a.ws_id = p_ws_id and a.partner = p_partner and a.request_id = p_id) then
    raise exception 'parent_portal_message_changed' using errcode = 'PT409';
  end if;
  select * into draft from private.parent_portal_message_drafts d where d.id = p_id;
  if found then
    if draft.ws_id <> p_ws_id or draft.partner <> p_partner then
      raise exception 'parent_portal_message_missing' using errcode = 'P0002';
    end if;
    if (draft.title, draft.body, draft.content, draft.everyone, draft.group_ids, draft.parent_ids)
       is distinct from (btrim(p_title), btrim(p_body), p_content, p_everyone, p_group_ids, p_parent_ids) then
      if draft.revision <> p_revision then
        raise exception 'parent_portal_message_changed' using errcode = 'PT409';
      end if;
      update private.parent_portal_message_drafts d
      set title = btrim(p_title), body = btrim(p_body), content = p_content,
        media_ids = media, everyone = p_everyone,
        group_ids = p_group_ids, parent_ids = p_parent_ids, revision = d.revision + 1,
        saved_at = statement_timestamp(), saved_by = p_actor
      where d.id = p_id returning * into draft;
    end if;
  elsif p_revision <> 0 then
    raise exception 'parent_portal_message_changed' using errcode = 'PT409';
  else
    -- Every draft is listed at once, so their number stays bounded.
    if (select count(*) from private.parent_portal_message_drafts d
        where d.ws_id = p_ws_id and d.partner = p_partner) >= 200 then
      raise exception 'parent_portal_draft_limit' using errcode = '54000';
    end if;
    insert into private.parent_portal_message_drafts
      (id, partner, ws_id, title, body, content, media_ids, everyone, group_ids, parent_ids, saved_by)
    values (p_id, p_partner, p_ws_id, btrim(p_title), btrim(p_body), p_content, media, p_everyone,
      p_group_ids, p_parent_ids, p_actor)
    returning * into draft;
  end if;
  return jsonb_build_object('id', draft.id, 'revision', draft.revision, 'savedAt', draft.saved_at);
end;
$$;
revoke all on function private.staff_parent_portal_save_draft_v2(text, uuid, uuid, uuid, integer, text, text, boolean, uuid[], uuid[], jsonb)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_save_draft_v2(text,uuid,uuid,uuid,integer,text,text,boolean,uuid[],uuid[],jsonb) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_save_draft_v2(text, uuid, uuid, uuid, integer, text, text, boolean, uuid[], uuid[], jsonb) to service_role;

-- Sends a message with its formatted text.
create function private.staff_parent_portal_announce_v3(
  p_partner text, p_ws_id uuid, p_actor uuid, p_request_id uuid, p_revision integer,
  p_title text, p_body text, p_everyone boolean, p_group_ids uuid[], p_parent_ids uuid[], p_content jsonb
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  message private.parent_portal_announcements;
  media uuid[];
begin
  perform private.parent_portal_message_guard(
    p_partner, p_ws_id, p_actor, p_request_id, p_everyone, p_group_ids, p_parent_ids);
  if p_revision is null or coalesce(char_length(btrim(p_title)), 0) not between 1 and 120
     or coalesce(char_length(btrim(p_body)), 0) not between 1 and 2000 then
    raise exception 'parent_portal_message_invalid' using errcode = '22023';
  end if;
  select * into message from private.parent_portal_announcements a
  where a.ws_id = p_ws_id and a.partner = p_partner and a.request_id = p_request_id;
  if found then
    if message.withdrawn_at is not null
       or (message.title, message.body, message.content)
         is distinct from (btrim(p_title), btrim(p_body), p_content)
       or exists (
         select 1 from private.parent_portal_recipients(
           p_partner, p_ws_id, p_everyone, p_group_ids, p_parent_ids) r
         where not exists (select 1 from private.parent_portal_notices n
           where n.announcement_id = message.id and n.parent_id = r.parent_id)) then
      raise exception 'parent_portal_message_changed' using errcode = 'PT409';
    end if;
  else
    if coalesce((select d.revision from private.parent_portal_message_drafts d
        where d.id = p_request_id and d.ws_id = p_ws_id and d.partner = p_partner), 0)
       <> p_revision then
      raise exception 'parent_portal_message_changed' using errcode = 'PT409';
    end if;
    media := private.parent_portal_message_media_ids(p_partner, p_ws_id, p_content);
    insert into private.parent_portal_announcements
      (partner, ws_id, request_id, title, body, content, media_ids, sent_by, everyone)
    values (p_partner, p_ws_id, p_request_id, btrim(p_title), btrim(p_body), p_content, media,
      p_actor, false)
    returning * into message;
    if private.parent_portal_deliver_message(
        p_partner, p_ws_id, message.id, p_everyone, p_group_ids, p_parent_ids) = 0 then
      raise exception 'parent_portal_no_recipients' using errcode = '55000';
    end if;
    delete from private.parent_portal_message_drafts d
    where d.id = p_request_id and d.ws_id = p_ws_id and d.partner = p_partner;
  end if;
  return jsonb_build_object('id', message.id, 'recipients',
    (select count(*) from private.parent_portal_notices n where n.announcement_id = message.id));
end;
$$;
revoke all on function private.staff_parent_portal_announce_v3(text, uuid, uuid, uuid, integer, text, text, boolean, uuid[], uuid[], jsonb)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_announce_v3(text,uuid,uuid,uuid,integer,text,text,boolean,uuid[],uuid[],jsonb) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_announce_v3(text, uuid, uuid, uuid, integer, text, text, boolean, uuid[], uuid[], jsonb) to service_role;

-- Without formatted text, a save also clears what the draft had.
create or replace function private.staff_parent_portal_save_draft(
  p_partner text, p_ws_id uuid, p_actor uuid, p_id uuid, p_revision integer,
  p_title text, p_body text, p_everyone boolean, p_group_ids uuid[], p_parent_ids uuid[]
) returns jsonb
language sql security definer
set search_path = pg_catalog, pg_temp
as $$
  select private.staff_parent_portal_save_draft_v2(p_partner, p_ws_id, p_actor, p_id, p_revision,
    p_title, p_body, p_everyone, p_group_ids, p_parent_ids, null)
$$;
revoke all on function private.staff_parent_portal_save_draft(text, uuid, uuid, uuid, integer, text, text, boolean, uuid[], uuid[])
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_save_draft(text,uuid,uuid,uuid,integer,text,text,boolean,uuid[],uuid[]) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_save_draft(text, uuid, uuid, uuid, integer, text, text, boolean, uuid[], uuid[]) to service_role;

create or replace function private.staff_parent_portal_announce_v2(
  p_partner text, p_ws_id uuid, p_actor uuid, p_request_id uuid, p_revision integer,
  p_title text, p_body text, p_everyone boolean, p_group_ids uuid[], p_parent_ids uuid[]
) returns jsonb
language sql security definer
set search_path = pg_catalog, pg_temp
as $$
  select private.staff_parent_portal_announce_v3(p_partner, p_ws_id, p_actor, p_request_id, p_revision,
    p_title, p_body, p_everyone, p_group_ids, p_parent_ids, null)
$$;
revoke all on function private.staff_parent_portal_announce_v2(text, uuid, uuid, uuid, integer, text, text, boolean, uuid[], uuid[])
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_announce_v2(text,uuid,uuid,uuid,integer,text,text,boolean,uuid[],uuid[]) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_announce_v2(text, uuid, uuid, uuid, integer, text, text, boolean, uuid[], uuid[]) to service_role;

-- Messages with formatted text carry it as `content`; others have no such key.
create or replace function private.staff_parent_portal_announcements_v2(p_partner text, p_ws_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
begin
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  return jsonb_build_object(
    'drafts', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'body', d.body,
        'everyone', d.everyone, 'classIds', to_jsonb(d.group_ids),
        'classNames', array(select g.name from public.workspace_user_groups g
          where g.ws_id = p_ws_id and g.id = any(d.group_ids)
            and not g.archived and g.is_guest is false order by lower(g.name), g.id),
        'parentIds', to_jsonb(d.parent_ids), 'revision', d.revision, 'savedAt', d.saved_at,
        'savedBy', nullif(btrim(u.display_name), ''))
          || case when d.content is null then '{}'::jsonb else jsonb_build_object('content', d.content) end order by d.saved_at desc, d.id)
      from private.parent_portal_message_drafts d left join public.users u on u.id = d.saved_by
      where d.ws_id = p_ws_id and d.partner = p_partner), '[]'::jsonb),
    'announcements', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body,
        'sentAt', a.sent_at, 'withdrawn', a.withdrawn_at is not null,
        'everyone', a.everyone, 'classNames', to_jsonb(a.group_names), 'chosen', a.chosen,
        'recipients', reach.total, 'read', reach.read)
          || case when a.content is null then '{}'::jsonb else jsonb_build_object('content', a.content) end order by a.sent_at desc, a.id)
      from (select * from private.parent_portal_announcements
        where ws_id = p_ws_id and partner = p_partner
        order by sent_at desc, id limit 200) a
      cross join lateral (
        select count(*) as total, count(n.read_at) as read
        from private.parent_portal_notices n where n.announcement_id = a.id) reach),
      '[]'::jsonb));
end;
$$;
revoke all on function private.staff_parent_portal_announcements_v2(text, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_announcements_v2(text,uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_announcements_v2(text, uuid) to service_role;

-- A message with formatted text is marked `rich`; the app reads it separately.
create or replace function private.parent_portal_visible_notices(p_partner text, p_parent_id uuid)
returns table (id uuid, created_at timestamptz, is_read boolean, body jsonb)
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  with recent as materialized (
    select n.* from private.parent_portal_notices n
    where n.partner = p_partner and n.parent_id = p_parent_id
      and n.created_at > statement_timestamp() - interval '180 days'
    order by n.created_at desc, n.id limit 100
  ), children as materialized (
    select (c ->> 'id')::uuid as id, c ->> 'name' as name
    from jsonb_array_elements(case when exists (select 1 from recent)
      then private.read_partner_parent_portal(p_partner, p_parent_id) -> 'children'
      else '[]'::jsonb end) c
  ), portals as materialized (
    select c.id, private.read_partner_parent_portal(p_partner, p_parent_id, c.id) as portal
    from children c where c.id in (select r.verification_id from recent r)
  ), items as (
    select p.id as child_id, (i ->> 'id')::uuid as id, i ->> 'title' as title,
      null::text as amount, null::text as currency
    from portals p, jsonb_array_elements(p.portal -> 'results') i
    union all
    select p.id, (i ->> 'id')::uuid, null, i ->> 'amount', i ->> 'currency'
    from portals p, jsonb_array_elements(p.portal -> 'invoices') i
    union all
    select c.id, (i ->> 'id')::uuid, i -> 'lesson' ->> 'title', null, null
    from children c, jsonb_array_elements(
      private.read_partner_parent_daily(p_partner, p_parent_id, c.id) -> 'daily') i
    where c.id in (select r.verification_id from recent r where r.kind = 'daily')
  ), released as (
    select r.id, r.created_at, r.read_at, r.kind, r.updated, c.id as child_id, c.name,
      count(*) as total, min(i.id::text) as item_id, min(i.title) as title,
      min(i.amount) as amount, min(i.currency) as currency
    from recent r join children c on c.id = r.verification_id
    join items i on i.child_id = r.verification_id and i.id = any(r.release_ids)
    group by r.id, r.created_at, r.read_at, r.kind, r.updated, c.id, c.name
  )
  select r.id, r.created_at, r.read_at is not null, jsonb_build_object(
    'kind', r.kind, 'updated', r.updated, 'childId', r.child_id, 'childName', r.name,
    'count', r.total,
    -- One item is named; several are only counted.
    'itemId', case when r.total = 1 then r.item_id end,
    'title', case when r.total = 1 then r.title end,
    'amount', case when r.total = 1 then r.amount end,
    'currency', case when r.total = 1 then r.currency end)
  from released r
  union all
  select r.id, r.created_at, r.read_at is not null, jsonb_build_object(
    'kind', 'announcement', 'title', a.title, 'body', a.body)
    || case when a.content is null then '{}'::jsonb else '{"rich": true}'::jsonb end
  from recent r join private.parent_portal_announcements a on a.id = r.announcement_id
  join private.parent_portal_partners p on p.partner = a.partner and p.ws_id = a.ws_id
  where a.withdrawn_at is null and exists (
    select 1 from children child
    join private.parent_portal_verifications v on v.id = child.id
    where v.ws_id = a.ws_id and v.partner = a.partner and v.parent_id = r.parent_id
      and (r.qualifying_links is null or exists (
        select from jsonb_array_elements(r.qualifying_links) q
        where (q->>'verification')::uuid = v.id and (q->>'verifiedAt')::timestamptz = v.verified_at
          and (q->>'link')::uuid = v.link_id
          and (q->>'contact')::uuid = v.contact_id and private.parent_portal_family_ready(v.id)
          and (q->>'group' is null or exists (
            select from private.parent_portal_classes(v.ws_id, v.contact_id) c
            where c.group_id = (q->>'group')::uuid))
      ))
  )
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_visible_notices(text, uuid)
  from public, anon, authenticated, service_role;

-- One message in full, for a parent who can see its notice now.
create function private.read_partner_parent_message(
  p_partner text, p_parent_id uuid, p_notice_id uuid
) returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
  select jsonb_build_object('message', (
    select jsonb_build_object('id', v.id, 'createdAt', v.created_at, 'title', a.title,
      'body', a.body, 'content', a.content, 'wsId', a.ws_id,
      'media', coalesce((select jsonb_agg(jsonb_build_object(
          'id', m.id, 'kind', m.kind, 'path', m.path) order by m.id)
        from private.parent_portal_message_media m
        where m.partner = a.partner and m.ws_id = a.ws_id and m.id = any(a.media_ids)
          and m.ready_at is not null and m.removing_at is null), '[]'::jsonb))
    from private.parent_portal_visible_notices(p_partner, p_parent_id) v
    join private.parent_portal_notices n on n.id = v.id
    join private.parent_portal_announcements a on a.id = n.announcement_id
    where v.id = p_notice_id))
$$;
revoke all on function private.read_partner_parent_message(text, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.read_partner_parent_message(text,uuid,uuid) review=service-role-parent-portal-guardian-read
grant execute on function private.read_partner_parent_message(text, uuid, uuid) to service_role;

commit;
