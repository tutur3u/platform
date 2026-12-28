-- Staff write a message to parents, keep it as a draft, and choose who gets it:
-- every parent, whole classes, single parents, or a mix. A sent message can go
-- to more parents later. There is no limit on how many are sent.
set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Classes and "everyone" are kept as chosen and looked up again on sending, so a
-- draft follows the class as it is then.
create table private.parent_portal_message_drafts (
  id uuid primary key,
  partner text not null,
  ws_id uuid not null,
  title text not null check (title = btrim(title) and char_length(title) <= 120),
  body text not null check (body = btrim(body) and char_length(body) <= 2000),
  everyone boolean not null,
  group_ids uuid[] not null check (cardinality(group_ids) <= 500),
  parent_ids uuid[] not null check (cardinality(parent_ids) <= 5000),
  revision integer not null default 1,
  saved_at timestamptz not null default statement_timestamp(),
  saved_by uuid not null,
  foreign key (ws_id, partner)
    references private.parent_portal_partners (ws_id, partner) on delete cascade
);
create index parent_portal_message_drafts_recent
  on private.parent_portal_message_drafts (ws_id, partner, saved_at desc, id);
alter table private.parent_portal_message_drafts enable row level security;
revoke all on table private.parent_portal_message_drafts
  from public, anon, authenticated, service_role;

-- A partner with drafts keeps its center, like one with sent messages.
create or replace function private.parent_portal_admin_dependents(p_partner text)
returns boolean
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select exists (select from private.parent_portal_verifications where partner = p_partner)
      or exists (select from private.parent_portal_announcements where partner = p_partner)
      or exists (select from private.parent_portal_message_drafts where partner = p_partner)
      or exists (select from private.parent_portal_notices where partner = p_partner)
      or exists (select from private.parent_portal_devices where partner = p_partner)
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_admin_dependents(text)
  from public, anon, authenticated, service_role;

-- Whom a sent message was addressed to. Class names are kept as they were, so
-- the list stays readable after a class is gone. Earlier messages went to all.
alter table private.parent_portal_announcements
  add column everyone boolean not null default true,
  add column group_names text[] not null default '{}',
  add column chosen boolean not null default false;

drop function private.parent_portal_recipients(text, uuid);
-- A guardian of several children is listed once. A class reaches a guardian only
-- through a verified child in that class.
create function private.parent_portal_recipients(
  p_partner text, p_ws_id uuid, p_everyone boolean, p_group_ids uuid[], p_parent_ids uuid[]
) returns table (parent_id uuid)
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select distinct v.parent_id
  from private.parent_portal_verifications v join public.users u on u.id = v.parent_id
  where v.partner = p_partner and v.ws_id = p_ws_id and v.revoked_at is null
    and (p_everyone or v.parent_id = any(p_parent_ids) or exists (
      select 1 from private.parent_portal_classes(p_ws_id, v.contact_id) c
      where c.group_id = any(p_group_ids)))
    and private.parent_portal_family_ready(v.id);
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_recipients(text, uuid, boolean, uuid[], uuid[])
  from public, anon, authenticated, service_role;

-- Locks the center, so its sends and saves wait for each other, and refuses a
-- center whose portal is off or an incomplete request.
create function private.parent_portal_message_guard(
  p_partner text, p_ws_id uuid, p_actor uuid, p_id uuid,
  p_everyone boolean, p_group_ids uuid[], p_parent_ids uuid[]
) returns void
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform 1 from private.parent_portal_partners
  where partner = p_partner and ws_id = p_ws_id for update;
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  if p_actor is null or p_id is null or p_everyone is null
     or p_group_ids is null or p_parent_ids is null
     or cardinality(p_group_ids) > 500 or cardinality(p_parent_ids) > 5000 then
    raise exception 'parent_portal_message_invalid' using errcode = '22023';
  end if;
end;
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_message_guard(text, uuid, uuid, uuid, boolean, uuid[], uuid[])
  from public, anon, authenticated, service_role;

-- Gives a message to everyone chosen who does not have it yet, and adds the
-- choice to its record. Returns how many got it now.
create function private.parent_portal_deliver_message(
  p_partner text, p_ws_id uuid, p_announcement_id uuid,
  p_everyone boolean, p_group_ids uuid[], p_parent_ids uuid[]
) returns integer
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  added integer;
begin
  insert into private.parent_portal_notices (partner, parent_id, kind, announcement_id)
  select p_partner, r.parent_id, 'announcement', p_announcement_id
  from private.parent_portal_recipients(p_partner, p_ws_id, p_everyone, p_group_ids, p_parent_ids) r
  on conflict (announcement_id, parent_id) do nothing;
  get diagnostics added = row_count;
  if added > 0 then
    update private.parent_portal_announcements a
    set everyone = a.everyone or p_everyone,
      group_names = array(
        select distinct n from (
          select unnest(a.group_names) as n
          union all
          select g.name from public.workspace_user_groups g
          where g.ws_id = p_ws_id and g.id = any(p_group_ids)
            and not g.archived and g.is_guest is false) names
        order by n),
      chosen = a.chosen or cardinality(p_parent_ids) > 0
    where a.id = p_announcement_id;
  end if;
  return added;
end;
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_deliver_message(text, uuid, uuid, boolean, uuid[], uuid[])
  from public, anon, authenticated, service_role;

create or replace function private.staff_parent_portal_announcements(p_partner text, p_ws_id uuid)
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
        'savedBy', nullif(btrim(u.display_name), '')) order by d.saved_at desc, d.id)
      from private.parent_portal_message_drafts d left join public.users u on u.id = d.saved_by
      where d.ws_id = p_ws_id and d.partner = p_partner), '[]'::jsonb),
    'announcements', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body,
        'sentAt', a.sent_at, 'withdrawn', a.withdrawn_at is not null,
        'everyone', a.everyone, 'classNames', to_jsonb(a.group_names), 'chosen', a.chosen,
        'recipients', reach.total, 'read', reach.read) order by a.sent_at desc, a.id)
      from (select * from private.parent_portal_announcements
        where ws_id = p_ws_id and partner = p_partner
        order by sent_at desc, id limit 200) a
      cross join lateral (
        select count(*) as total, count(n.read_at) as read
        from private.parent_portal_notices n where n.announcement_id = a.id) reach),
      '[]'::jsonb));
end;
$$;
revoke all on function private.staff_parent_portal_announcements(text, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_announcements(text,uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_announcements(text, uuid) to service_role;

-- Everyone a message could go to: one row per parent and child, with the child's
-- classes. `ready` is false until staff verify the parent for that child. With a
-- message it also lists who has it, and whether they read it.
create function private.staff_parent_portal_message_people(
  p_partner text, p_ws_id uuid, p_announcement_id uuid default null
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  if p_announcement_id is not null and not exists (
    select 1 from private.parent_portal_announcements a
    where a.id = p_announcement_id and a.ws_id = p_ws_id and a.partner = p_partner
  ) then
    raise exception 'parent_portal_message_missing' using errcode = 'P0002';
  end if;
  return (
    with members as materialized (
      select * from private.parent_portal_classes(p_ws_id)
    ), people as (
      select l.id, l.parent_user_id as parent_id, nullif(btrim(u.display_name), '') as parent_name,
        coalesce(nullif(btrim(c.display_name), ''), nullif(btrim(c.full_name), '')) as child_name,
        array(select m.group_id from members m where m.contact_id = c.id order by m.group_id) as groups,
        v.id is not null and private.parent_portal_family_ready(v.id) as ready
      from public.tulearn_parent_student_links l
      join public.workspace_users c on c.id = l.student_workspace_user_id and c.ws_id = l.ws_id
      join public.users u on u.id = l.parent_user_id
      left join private.parent_portal_verifications v on v.link_id = l.id
        and v.partner = p_partner and v.ws_id = p_ws_id and v.accepted_at = l.accepted_at
        and v.revoked_at is null
      where l.ws_id = p_ws_id and l.status = 'active' and l.revoked_at is null
        and l.accepted_at is not null and c.archived is false
    )
    select jsonb_build_object(
      'classes', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name)
          order by lower(g.name), g.id)
        from public.workspace_user_groups g
        where g.id in (select m.group_id from members m)), '[]'::jsonb),
      'people', coalesce((select jsonb_agg(jsonb_build_object('parentId', p.parent_id,
          'parentName', p.parent_name, 'childName', p.child_name,
          'classIds', to_jsonb(p.groups), 'ready', p.ready)
          order by lower(p.parent_name) nulls last, lower(p.child_name) nulls last, p.id)
        from people p), '[]'::jsonb),
      'received', coalesce((select jsonb_agg(jsonb_build_object('parentId', n.parent_id,
          'read', n.read_at is not null) order by n.parent_id)
        from private.parent_portal_notices n
        where n.announcement_id = p_announcement_id), '[]'::jsonb))
  );
end;
$$;
revoke all on function private.staff_parent_portal_message_people(text, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_message_people(text,uuid,uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_message_people(text, uuid, uuid) to service_role;

-- `p_revision` is the revision staff edited, 0 for a new draft. A draft someone
-- else saved or sent in the meantime is refused; the same words again are not.
create function private.staff_parent_portal_save_draft(
  p_partner text, p_ws_id uuid, p_actor uuid, p_id uuid, p_revision integer,
  p_title text, p_body text, p_everyone boolean, p_group_ids uuid[], p_parent_ids uuid[]
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  draft private.parent_portal_message_drafts;
begin
  perform private.parent_portal_message_guard(
    p_partner, p_ws_id, p_actor, p_id, p_everyone, p_group_ids, p_parent_ids);
  if p_revision is null or p_title is null or p_body is null
     or char_length(btrim(p_title)) > 120 or char_length(btrim(p_body)) > 2000 then
    raise exception 'parent_portal_message_invalid' using errcode = '22023';
  end if;
  if exists (select 1 from private.parent_portal_announcements a
      where a.ws_id = p_ws_id and a.partner = p_partner and a.request_id = p_id) then
    raise exception 'parent_portal_message_changed' using errcode = 'PT409';
  end if;
  select * into draft from private.parent_portal_message_drafts d where d.id = p_id;
  if found then
    if draft.ws_id <> p_ws_id or draft.partner <> p_partner then
      raise exception 'parent_portal_message_missing' using errcode = 'P0002';
    end if;
    if (draft.title, draft.body, draft.everyone, draft.group_ids, draft.parent_ids)
       is distinct from (btrim(p_title), btrim(p_body), p_everyone, p_group_ids, p_parent_ids) then
      if draft.revision <> p_revision then
        raise exception 'parent_portal_message_changed' using errcode = 'PT409';
      end if;
      update private.parent_portal_message_drafts d
      set title = btrim(p_title), body = btrim(p_body), everyone = p_everyone,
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
      (id, partner, ws_id, title, body, everyone, group_ids, parent_ids, saved_by)
    values (p_id, p_partner, p_ws_id, btrim(p_title), btrim(p_body), p_everyone,
      p_group_ids, p_parent_ids, p_actor)
    returning * into draft;
  end if;
  return jsonb_build_object('id', draft.id, 'revision', draft.revision, 'savedAt', draft.saved_at);
end;
$$;
revoke all on function private.staff_parent_portal_save_draft(
  text, uuid, uuid, uuid, integer, text, text, boolean, uuid[], uuid[])
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_save_draft(text,uuid,uuid,uuid,integer,text,text,boolean,uuid[],uuid[]) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_save_draft(
  text, uuid, uuid, uuid, integer, text, text, boolean, uuid[], uuid[]) to service_role;

create function private.staff_parent_portal_delete_draft(
  p_partner text, p_ws_id uuid, p_id uuid
) returns void
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  delete from private.parent_portal_message_drafts d
  where d.id = p_id and d.ws_id = p_ws_id and d.partner = p_partner;
end;
$$;
revoke all on function private.staff_parent_portal_delete_draft(text, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_delete_draft(text,uuid,uuid) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_delete_draft(text, uuid, uuid) to service_role;

-- Sends a message once per `p_request_id`, the ID of its draft, and drops the
-- draft. `p_revision` is the revision staff see, 0 for a message never saved: a
-- draft someone else saved or deleted since is refused. Repeating a request
-- sends nothing twice; other words, or parents it did not reach, are refused.
drop function private.staff_parent_portal_announce(text, uuid, uuid, uuid, text, text);
create function private.staff_parent_portal_announce(
  p_partner text, p_ws_id uuid, p_actor uuid, p_request_id uuid, p_revision integer,
  p_title text, p_body text, p_everyone boolean, p_group_ids uuid[], p_parent_ids uuid[]
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  message private.parent_portal_announcements;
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
       or (message.title, message.body) is distinct from (btrim(p_title), btrim(p_body))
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
    insert into private.parent_portal_announcements
      (partner, ws_id, request_id, title, body, sent_by, everyone)
    values (p_partner, p_ws_id, p_request_id, btrim(p_title), btrim(p_body), p_actor, false)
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
revoke all on function private.staff_parent_portal_announce(
  text, uuid, uuid, uuid, integer, text, text, boolean, uuid[], uuid[])
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_announce(text,uuid,uuid,uuid,integer,text,text,boolean,uuid[],uuid[]) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_announce(
  text, uuid, uuid, uuid, integer, text, text, boolean, uuid[], uuid[]) to service_role;

-- `recipients` counts only those who did not have the message before.
create function private.staff_parent_portal_send_more(
  p_partner text, p_ws_id uuid, p_actor uuid, p_announcement_id uuid,
  p_everyone boolean, p_group_ids uuid[], p_parent_ids uuid[]
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform private.parent_portal_message_guard(
    p_partner, p_ws_id, p_actor, p_announcement_id, p_everyone, p_group_ids, p_parent_ids);
  perform 1 from private.parent_portal_announcements a
  where a.id = p_announcement_id and a.ws_id = p_ws_id and a.partner = p_partner
    and a.withdrawn_at is null for update;
  if not found then
    raise exception 'parent_portal_message_missing' using errcode = 'P0002';
  end if;
  return jsonb_build_object('id', p_announcement_id, 'recipients',
    private.parent_portal_deliver_message(
      p_partner, p_ws_id, p_announcement_id, p_everyone, p_group_ids, p_parent_ids));
end;
$$;
revoke all on function private.staff_parent_portal_send_more(
  text, uuid, uuid, uuid, boolean, uuid[], uuid[])
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_send_more(text,uuid,uuid,uuid,boolean,uuid[],uuid[]) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_send_more(
  text, uuid, uuid, uuid, boolean, uuid[], uuid[]) to service_role;
