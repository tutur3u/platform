set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- What the parent app tells a guardian about: reports, grades and invoices as
-- they are published, and messages the center sends to every family. A notice
-- holds references only. Its text is read through the portal's own rules each
-- time, so a withdrawn or no longer shared item leaves the list with it.

-- Stops phone alerts for a partner at once; the in-app list keeps working.
alter table private.parent_portal_partners
  add column push_enabled boolean not null default false;

create table private.parent_portal_announcements (
  id uuid primary key default gen_random_uuid(),
  partner text not null,
  ws_id uuid not null,
  -- Chosen by the sender's screen, so a repeated request sends once.
  request_id uuid not null,
  title text not null check (title = btrim(title) and char_length(title) between 1 and 120),
  body text not null check (body = btrim(body) and char_length(body) between 1 and 2000),
  sent_at timestamptz not null default statement_timestamp(),
  sent_by uuid not null,
  withdrawn_at timestamptz,
  withdrawn_by uuid,
  foreign key (ws_id, partner) references private.parent_portal_partners(ws_id, partner)
    on delete cascade,
  unique (ws_id, partner, request_id),
  check ((withdrawn_at is null) = (withdrawn_by is null))
);
create index parent_portal_announcements_recent
  on private.parent_portal_announcements(ws_id, partner, sent_at desc, id);

create table private.parent_portal_notices (
  id uuid primary key default gen_random_uuid(),
  partner text not null references private.parent_portal_partners(partner) on delete cascade,
  parent_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('report', 'grade', 'invoice', 'announcement')),
  verification_id uuid references private.parent_portal_verifications(id) on delete cascade,
  release_ids uuid[] not null default '{}',
  announcement_id uuid references private.parent_portal_announcements(id) on delete cascade,
  -- True when every item was already shared and has been published again.
  updated boolean not null default false,
  created_at timestamptz not null default statement_timestamp(),
  read_at timestamptz,
  check ((kind = 'announcement') = (announcement_id is not null)),
  check ((kind = 'announcement') = (verification_id is null)),
  -- Items published together share one notice per kind.
  unique (verification_id, kind, created_at),
  unique (announcement_id, parent_id)
);
create index parent_portal_notices_recent
  on private.parent_portal_notices(parent_id, partner, created_at desc, id);

create table private.parent_portal_devices (
  id uuid primary key default gen_random_uuid(),
  partner text not null references private.parent_portal_partners(partner) on delete cascade,
  parent_id uuid not null references public.users(id) on delete cascade,
  token text not null unique
    check (char_length(token) between 20 and 1024 and token ~ '^[A-Za-z0-9_:.-]+$'),
  platform text not null check (platform in ('ios', 'android')),
  language text not null check (language in ('en', 'vi')),
  seen_at timestamptz not null default statement_timestamp()
);
create index parent_portal_devices_by_parent
  on private.parent_portal_devices(parent_id, partner, seen_at desc);

-- Alerts still to be sent. A row is deleted once its alert is sent or given up.
create table private.parent_portal_pushes (
  notice_id uuid primary key references private.parent_portal_notices(id) on delete cascade,
  queued_at timestamptz not null default statement_timestamp(),
  attempts integer not null default 0 check (attempts between 0 and 3),
  claim uuid,
  not_before timestamptz not null default statement_timestamp()
);
create index parent_portal_pushes_due on private.parent_portal_pushes(not_before, notice_id);

alter table private.parent_portal_announcements enable row level security;
alter table private.parent_portal_notices enable row level security;
alter table private.parent_portal_devices enable row level security;
alter table private.parent_portal_pushes enable row level security;
revoke all on table private.parent_portal_announcements, private.parent_portal_notices,
  private.parent_portal_devices, private.parent_portal_pushes
  from public, anon, authenticated, service_role;

-- Queues an alert when the partner sends them and the guardian has a device.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_queue_push()
returns trigger
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  insert into private.parent_portal_pushes (notice_id)
  select new.id
  where exists (select 1 from private.parent_portal_partners p
      where p.partner = new.partner and p.push_enabled)
    and exists (select 1 from private.parent_portal_devices d
      where d.partner = new.partner and d.parent_id = new.parent_id);
  return null;
end;
$$;
create trigger parent_portal_queue_push
  after insert on private.parent_portal_notices
  for each row execute function private.parent_portal_queue_push();

-- One notice per publication and kind. An item published again moves to the
-- new notice, so the list names it once and never holds more rows than
-- releases.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_note_release()
returns trigger
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  family private.parent_portal_verifications%rowtype;
  again boolean := false;
begin
  if tg_op = 'UPDATE' then
    again := old.revoked_at is null;
    update private.parent_portal_notices
    set release_ids = array_remove(release_ids, new.id)
    where verification_id = new.verification_id and new.id = any(release_ids);
    delete from private.parent_portal_notices
    where verification_id = new.verification_id and release_ids = '{}';
  end if;
  select * into strict family from private.parent_portal_verifications
  where id = new.verification_id;
  insert into private.parent_portal_notices as n
    (partner, parent_id, kind, verification_id, release_ids, updated, created_at)
  select family.partner, family.parent_id,
    case when new.report_id is not null then 'report'
      when new.invoice_id is not null then 'invoice' else 'grade' end,
    family.id, array[new.id], again, new.published_at
  where exists (select 1 from public.users u where u.id = family.parent_id)
  on conflict (verification_id, kind, created_at) do update
    set release_ids = n.release_ids || excluded.release_ids,
      updated = n.updated and excluded.updated;
  return null;
end;
$$;
create trigger parent_portal_note_release
  after insert or update of published_at on private.parent_portal_releases
  for each row when (new.revoked_at is null)
  execute function private.parent_portal_note_release();

-- The guardian's newest notices that still lead to something they can read.
-- Sharing, consent and content come from read_partner_parent_portal.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_visible_notices(p_partner text, p_parent_id uuid)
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
  from recent r join private.parent_portal_announcements a on a.id = r.announcement_id
  join private.parent_portal_partners p on p.partner = a.partner and p.ws_id = a.ws_id
  where a.withdrawn_at is null and exists (select 1 from children)
$$;

create function private.read_partner_parent_notices(p_partner text, p_parent_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
  select jsonb_build_object('notices', coalesce(jsonb_agg(
    n.body || jsonb_build_object('id', n.id, 'createdAt', n.created_at, 'read', n.is_read)
    order by n.created_at desc, n.id), '[]'::jsonb))
  from (select * from private.parent_portal_visible_notices(p_partner, p_parent_id) v
    order by v.created_at desc, v.id limit 50) n
$$;

create function private.mark_partner_parent_notices_read(
  p_partner text, p_parent_id uuid, p_ids uuid[]
) returns integer
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  marked integer;
begin
  if p_ids is null or cardinality(p_ids) not between 1 and 50 then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  update private.parent_portal_notices set read_at = statement_timestamp()
  where partner = p_partner and parent_id = p_parent_id and id = any(p_ids) and read_at is null;
  get diagnostics marked = row_count;
  return marked;
end;
$$;

-- Registers the phone for the guardian signed in on it. A token belongs to one
-- account, so signing in as someone else moves it. False when the account has
-- no child to hear about.
create function private.save_partner_parent_device(
  p_partner text, p_parent_id uuid, p_token text, p_platform text, p_language text
) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if jsonb_array_length(
      private.read_partner_parent_portal(p_partner, p_parent_id) -> 'children') = 0 then
    return false;
  end if;
  insert into private.parent_portal_devices as d (partner, parent_id, token, platform, language)
  values (p_partner, p_parent_id, p_token, p_platform, p_language)
  on conflict (token) do update set partner = excluded.partner, parent_id = excluded.parent_id,
    platform = excluded.platform, language = excluded.language, seen_at = statement_timestamp();
  delete from private.parent_portal_devices where id in (
    select d.id from private.parent_portal_devices d
    where d.partner = p_partner and d.parent_id = p_parent_id
    order by d.seen_at desc, (d.token = p_token) desc, d.id offset 5);
  return true;
end;
$$;

create function private.remove_partner_parent_device(
  p_partner text, p_parent_id uuid, p_token text
) returns void
language sql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
  delete from private.parent_portal_devices
  where partner = p_partner and parent_id = p_parent_id and token = p_token
$$;

-- Guardians who can open the portal now, each once however many children.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_recipients(p_partner text, p_ws_id uuid)
returns table (parent_id uuid)
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select distinct v.parent_id
  from private.parent_portal_verifications v join public.users u on u.id = v.parent_id
  where v.partner = p_partner and v.ws_id = p_ws_id and v.revoked_at is null
    and private.parent_portal_family_ready(v.id)
$$;

create function private.staff_parent_portal_announcements(p_partner text, p_ws_id uuid)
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
    'recipients', (select count(*) from private.parent_portal_recipients(p_partner, p_ws_id)),
    'announcements', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body,
        'sentAt', a.sent_at, 'withdrawn', a.withdrawn_at is not null,
        'recipients', (select count(*) from private.parent_portal_notices n
          where n.announcement_id = a.id),
        'read', (select count(*) from private.parent_portal_notices n
          where n.announcement_id = a.id and n.read_at is not null))
        order by a.sent_at desc, a.id)
      from (select * from private.parent_portal_announcements
        where ws_id = p_ws_id and partner = p_partner
        order by sent_at desc, id limit 20) a), '[]'::jsonb));
end;
$$;

-- Sends one message to every guardian who can open the portal now. At most ten
-- a day, so a mistake or a stolen session cannot flood families.
create function private.staff_parent_portal_announce(
  p_partner text, p_ws_id uuid, p_actor uuid, p_request_id uuid, p_title text, p_body text
) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  sent uuid;
  reached integer;
begin
  -- Also makes sends for one center wait for each other.
  perform 1 from private.parent_portal_partners
  where partner = p_partner and ws_id = p_ws_id for update;
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  if p_actor is null or p_request_id is null
     or coalesce(char_length(btrim(p_title)), 0) not between 1 and 120
     or coalesce(char_length(btrim(p_body)), 0) not between 1 and 2000 then
    raise exception 'parent_portal_message_invalid' using errcode = '22023';
  end if;
  select a.id into sent from private.parent_portal_announcements a
  where a.ws_id = p_ws_id and a.partner = p_partner and a.request_id = p_request_id;
  if not found then
    if (select count(*) from private.parent_portal_announcements a
        where a.ws_id = p_ws_id and a.partner = p_partner
          and a.sent_at > statement_timestamp() - interval '24 hours') >= 10 then
      raise exception 'parent_portal_message_limit' using errcode = '54000';
    end if;
    insert into private.parent_portal_announcements
      (partner, ws_id, request_id, title, body, sent_by)
    values (p_partner, p_ws_id, p_request_id, btrim(p_title), btrim(p_body), p_actor)
    returning id into sent;
    insert into private.parent_portal_notices (partner, parent_id, kind, announcement_id)
    select p_partner, r.parent_id, 'announcement', sent
    from private.parent_portal_recipients(p_partner, p_ws_id) r;
    get diagnostics reached = row_count;
    if reached = 0 then
      raise exception 'parent_portal_no_recipients' using errcode = '55000';
    end if;
  end if;
  return jsonb_build_object('id', sent, 'recipients',
    (select count(*) from private.parent_portal_notices n where n.announcement_id = sent));
end;
$$;

create function private.staff_parent_portal_withdraw_announcement(
  p_partner text, p_ws_id uuid, p_actor uuid, p_announcement_id uuid
) returns void
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  update private.parent_portal_announcements
  set withdrawn_at = coalesce(withdrawn_at, statement_timestamp()),
    withdrawn_by = coalesce(withdrawn_by, p_actor)
  where id = p_announcement_id and partner = p_partner and ws_id = p_ws_id
    and p_actor is not null;
  if not found then
    raise exception 'parent_portal_message_missing' using errcode = 'P0002';
  end if;
  delete from private.parent_portal_pushes q using private.parent_portal_notices n
  where n.id = q.notice_id and n.announcement_id = p_announcement_id;
end;
$$;

-- Hands the sender up to p_limit alerts under one claim. Each alert is offered
-- at most three times and only within an hour of the update. It is dropped when
-- the guardian has read the notice, can no longer see it, or has no device.
-- Only the kind of update leaves the database, never a name, mark or amount.
create function private.claim_parent_portal_pushes(p_limit integer default 25)
returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  this_claim uuid := gen_random_uuid();
  due record;
  shown jsonb;
  phones jsonb;
  alerts jsonb := '[]'::jsonb;
begin
  if p_limit is null or p_limit not between 1 and 25 then
    raise exception 'parent_portal_page_invalid' using errcode = '22023';
  end if;
  delete from private.parent_portal_pushes where notice_id in (
    select q.notice_id from private.parent_portal_pushes q
    where q.not_before <= statement_timestamp()
      and (q.queued_at < statement_timestamp() - interval '1 hour' or q.attempts >= 3)
    order by q.not_before, q.notice_id limit 500 for update skip locked);
  for due in
    select q.notice_id, n.partner, n.parent_id
    from private.parent_portal_pushes q
    join private.parent_portal_notices n on n.id = q.notice_id
    join private.parent_portal_partners p on p.partner = n.partner and p.push_enabled
    where q.not_before <= statement_timestamp() and q.attempts < 3
      and q.queued_at >= statement_timestamp() - interval '1 hour'
    order by q.not_before, q.notice_id limit p_limit
    for update of q skip locked
  loop
    select v.body into shown
    from private.parent_portal_visible_notices(due.partner, due.parent_id) v
    where v.id = due.notice_id and not v.is_read;
    select jsonb_agg(jsonb_build_object('token', d.token,
        'platform', d.platform, 'language', d.language)
      order by d.seen_at desc) into phones
    from private.parent_portal_devices d
    where d.partner = due.partner and d.parent_id = due.parent_id;
    if shown is null or phones is null then
      delete from private.parent_portal_pushes where notice_id = due.notice_id;
    else
      update private.parent_portal_pushes set claim = this_claim, attempts = attempts + 1,
        not_before = statement_timestamp() + interval '2 minutes'
      where notice_id = due.notice_id;
      alerts := alerts || jsonb_build_object('noticeId', due.notice_id, 'partner', due.partner,
        'kind', shown ->> 'kind', 'updated', coalesce((shown ->> 'updated')::boolean, false),
        'count', coalesce((shown ->> 'count')::integer, 1), 'devices', phones);
    end if;
  end loop;
  return jsonb_build_object('claim', this_claim, 'alerts', alerts);
end;
$$;

-- Ends a claim: finished alerts are deleted, the rest wait for their next try.
-- Tokens the provider no longer knows are forgotten.
create function private.settle_parent_portal_pushes(
  p_claim uuid, p_finished uuid[], p_dead_tokens text[]
) returns integer
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  settled integer;
begin
  if p_claim is null or cardinality(p_finished) > 25 or cardinality(p_dead_tokens) > 125 then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  delete from private.parent_portal_devices where token = any(p_dead_tokens);
  delete from private.parent_portal_pushes
  where claim = p_claim and notice_id = any(p_finished);
  get diagnostics settled = row_count;
  return settled;
end;
$$;

revoke all on function
  private.parent_portal_queue_push(),
  private.parent_portal_note_release(),
  private.parent_portal_visible_notices(text, uuid),
  private.parent_portal_recipients(text, uuid),
  private.read_partner_parent_notices(text, uuid),
  private.mark_partner_parent_notices_read(text, uuid, uuid[]),
  private.save_partner_parent_device(text, uuid, text, text, text),
  private.remove_partner_parent_device(text, uuid, text),
  private.staff_parent_portal_announcements(text, uuid),
  private.staff_parent_portal_announce(text, uuid, uuid, uuid, text, text),
  private.staff_parent_portal_withdraw_announcement(text, uuid, uuid, uuid),
  private.claim_parent_portal_pushes(integer),
  private.settle_parent_portal_pushes(uuid, uuid[], text[])
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.read_partner_parent_notices(text,uuid) review=service-role-parent-portal-guardian-read
grant execute on function private.read_partner_parent_notices(text, uuid) to service_role;
-- tuturuuu: reviewed(function-grant): private.mark_partner_parent_notices_read(text,uuid,uuid[]) review=service-role-parent-portal-guardian-write
grant execute on function private.mark_partner_parent_notices_read(text, uuid, uuid[]) to service_role;
-- tuturuuu: reviewed(function-grant): private.save_partner_parent_device(text,uuid,text,text,text) review=service-role-parent-portal-guardian-write
grant execute on function private.save_partner_parent_device(text, uuid, text, text, text) to service_role;
-- tuturuuu: reviewed(function-grant): private.remove_partner_parent_device(text,uuid,text) review=service-role-parent-portal-guardian-write
grant execute on function private.remove_partner_parent_device(text, uuid, text) to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_announcements(text,uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_announcements(text, uuid) to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_announce(text,uuid,uuid,uuid,text,text) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_announce(text, uuid, uuid, uuid, text, text) to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_withdraw_announcement(text,uuid,uuid,uuid) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_withdraw_announcement(text, uuid, uuid, uuid) to service_role;
-- tuturuuu: reviewed(function-grant): private.claim_parent_portal_pushes(integer) review=service-role-parent-portal-push-worker
grant execute on function private.claim_parent_portal_pushes(integer) to service_role;
-- tuturuuu: reviewed(function-grant): private.settle_parent_portal_pushes(uuid,uuid[],text[]) review=service-role-parent-portal-push-worker
grant execute on function private.settle_parent_portal_pushes(uuid, uuid[], text[]) to service_role;
