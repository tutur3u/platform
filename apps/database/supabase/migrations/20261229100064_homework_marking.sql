-- Staff mark handed in homework question by question and return it. Parents
-- see it at once: the marks live beside the work, not in the approved daily
-- report, so returning needs no approval and never hides the report.
--
-- "review_content": { homework item ID: { "passed": boolean, "score": number or
-- null, "comment": text or null } }. A question that passed is closed. The
-- others can be handed in again.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

alter table private.homework_submissions
  add column review_content jsonb check (jsonb_typeof(review_content) = 'object'),
  add column returned_at timestamptz,
  add constraint homework_submissions_returned check (
    (review_content is null) = (returned_at is null)
    and (returned_at is null or submitted_at is not null));

-- Every attempt that was returned, as it was handed in and marked.
create table private.homework_returns (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null,
  attempt integer not null check (attempt > 0),
  answers_content jsonb not null,
  submitted_at timestamptz not null,
  review_content jsonb not null,
  returned_at timestamptz not null default statement_timestamp(),
  returned_by uuid not null,
  unique (submission_id, attempt)
);
alter table private.homework_returns enable row level security;
revoke all on table private.homework_returns from public, anon, authenticated, service_role;
grant select on table private.homework_returns to service_role;

-- Whether a question to hand in has not passed yet.
-- tuturuuu: no-grant (internal)
create function private.homework_has_open_question(p_items jsonb, p_details jsonb, p_review jsonb)
returns boolean language sql immutable set search_path to 'pg_catalog', 'pg_temp'
as $$
  select exists (select from jsonb_array_elements(p_items) i(item)
    where p_details -> 'hand_in' ? (i.item ->> 'id')
      and p_review #> array[i.item ->> 'id', 'passed'] is distinct from 'true'::jsonb)
$$;

-- New answers for the open questions, with the handed in ones for the closed.
-- tuturuuu: no-grant (internal)
create function private.homework_open_answers(p_answers jsonb, p_handed_in jsonb, p_review jsonb)
returns jsonb language sql immutable set search_path to 'pg_catalog', 'pg_temp'
as $$
  select (p_answers - coalesce(array_agg(r.id), '{}'))
    || coalesce(jsonb_object_agg(r.id, p_handed_in -> r.id) filter (where p_handed_in ? r.id), '{}')
  from jsonb_each(p_review) r(id, mark) where r.mark -> 'passed' = 'true'::jsonb
$$;

-- The result's one tick counts a question that passed as done, whoever writes
-- the result. A question staff ticked themselves keeps their answer.
-- tuturuuu: no-grant (internal)
create function private.count_passed_homework()
returns trigger language plpgsql security definer set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  review jsonb;
  done boolean;
  unmarked boolean;
begin
  select s.review_content into review from private.homework_submissions s
  where s.post_id = new.post_id and s.contact_id = new.user_id and s.returned_at is not null;
  if review is null then return new; end if;
  select bool_and(coalesce((new.homework_results #>> array[i.item ->> 'id', 'completed'])::boolean,
      (review #>> array[i.item ->> 'id', 'passed'])::boolean, false)),
    bool_or(not coalesce(new.homework_results ? (i.item ->> 'id'), false))
  into done, unmarked
  from private.user_group_posts p, jsonb_array_elements(p.homework_content) i(item)
  where p.id = new.post_id;
  if unmarked then new.is_completed := done; end if;
  return new;
end;
$$;
create trigger count_passed_homework
  before insert or update of is_completed, homework_results on private.user_group_post_checks
  for each row execute function private.count_passed_homework();

alter table private.parent_portal_notices
  drop constraint parent_portal_notices_kind_check,
  add constraint parent_portal_notices_kind_check
    check (kind in ('report', 'daily', 'homework', 'grade', 'invoice', 'announcement'));

-- A notice about returned homework stays when its daily report is sent again.
-- tuturuuu: no-grant (internal)
CREATE OR REPLACE FUNCTION private.parent_portal_note_release()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  family private.parent_portal_verifications%rowtype;
  again boolean := false;
begin
  if tg_op = 'UPDATE' then
    again := old.revoked_at is null;
    update private.parent_portal_notices
    set release_ids = array_remove(release_ids, new.id)
    where verification_id = new.verification_id and new.id = any(release_ids)
      and kind <> 'homework';
    delete from private.parent_portal_notices
    where verification_id = new.verification_id and release_ids = '{}';
  end if;
  select * into strict family from private.parent_portal_verifications
  where id = new.verification_id;
  insert into private.parent_portal_notices as n
    (partner, parent_id, kind, verification_id, release_ids, updated, created_at)
  select family.partner, family.parent_id,
    case when new.report_id is not null then 'report'
      when new.post_id is not null then 'daily'
      when new.invoice_id is not null then 'invoice' else 'grade' end,
    family.id, array[new.id], again, new.published_at
  where exists (select 1 from public.users u where u.id = family.parent_id)
  on conflict (verification_id, kind, created_at) do update
    set release_ids = n.release_ids || excluded.release_ids,
      updated = n.updated and excluded.updated;
  return null;
end;
$function$;

-- tuturuuu: no-grant (internal)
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
    where c.id in (select r.verification_id from recent r where r.kind in ('daily', 'homework'))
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

create or replace function private.read_partner_parent_hand_ins(
  p_partner text, p_parent_id uuid, p_child_id uuid)
returns jsonb language sql stable security definer set search_path to 'pg_catalog', 'pg_temp'
set "TimeZone" to 'UTC'
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.release_id,
    'handIn', private.homework_has_hand_in(p.homework_details_content),
    'deadline', p.homework_details_content -> 'deadline',
    'submittedAt', s.submitted_at, 'returnedAt', s.returned_at,
    'redo', s.returned_at is not null and private.homework_has_open_question(
      p.homework_content, p.homework_details_content, s.review_content))), '[]'::jsonb)
  from private.partner_parent_class_days(p_partner, p_parent_id, p_child_id) d
  join private.user_group_posts p on p.id = d.post_id
  left join private.homework_submissions s
    on s.post_id = d.post_id and s.contact_id = d.contact_id
  where p.formatted_content is not null or p.homework_details_content is not null
$$;

create or replace function private.read_partner_parent_class_day(
  p_partner text, p_parent_id uuid, p_child_id uuid, p_release_id uuid)
returns jsonb language sql stable security definer set search_path to 'pg_catalog', 'pg_temp'
set "TimeZone" to 'UTC'
as $$
  select jsonb_build_object('wsId', d.ws_id, 'postId', d.post_id, 'contactId', d.contact_id,
    'content', p.content, 'formatted_content', p.formatted_content,
    'homework_content', p.homework_content,
    'homework_details_content', p.homework_details_content,
    'version', coalesce(s.version, 0), 'answers', s.answers_content,
    'draft', private.homework_open_answers(s.draft_content, s.answers_content, s.review_content),
    'submittedAt', s.submitted_at, 'review', s.review_content, 'returnedAt', s.returned_at,
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'itemId', f.item_id,
        'kind', f.kind, 'path', f.path, 'mime', f.mime, 'seconds', f.seconds) order by f.created_at, f.id)
      from private.homework_submission_files f
      where f.post_id = d.post_id and f.contact_id = d.contact_id
        and f.ready_at is not null and f.removing_at is null), '[]'::jsonb))
  from private.partner_parent_class_days(p_partner, p_parent_id, p_child_id, p_release_id) d
  join private.user_group_posts p on p.id = d.post_id
  left join private.homework_submissions s
    on s.post_id = d.post_id and s.contact_id = d.contact_id
  where p_release_id is not null
$$;

-- Saves a draft or hands the work in. Closed questions keep what was handed in.
-- A file that neither the new work nor a returned attempt names is unused again.
create or replace function private.save_partner_parent_homework(
  p_partner text, p_parent_id uuid, p_child_id uuid, p_release_id uuid,
  p_version integer, p_answers jsonb, p_submit boolean)
returns jsonb language plpgsql volatile security definer set search_path to 'pg_catalog', 'pg_temp'
set "TimeZone" to 'UTC'
as $$
declare
  day record;
  post private.user_group_posts%rowtype;
  work private.homework_submissions%rowtype;
  named uuid[];
  held integer;
begin
  if p_version is null or p_submit is null
    or jsonb_typeof(p_answers) is distinct from 'object' then
    raise exception 'homework_invalid' using errcode = '22023';
  end if;
  select * into day from private.partner_parent_class_days(
    p_partner, p_parent_id, p_child_id, p_release_id);
  if p_release_id is null or not found then return '{"status":"missing"}'; end if;
  -- Holds off an edit that would remove a question being answered.
  select * into post from private.user_group_posts p where p.id = day.post_id for share;
  if not found or not private.homework_has_hand_in(post.homework_details_content)
    or exists (select from jsonb_object_keys(p_answers) answered(id)
      where not coalesce(post.homework_details_content -> 'hand_in' ? answered.id, false)
        or not coalesce(post.homework_content
          @> jsonb_build_array(jsonb_build_object('id', answered.id)), false)) then
    return '{"status":"changed"}';
  end if;

  insert into private.homework_submissions (ws_id, post_id, contact_id)
  values (day.ws_id, day.post_id, day.contact_id) on conflict (post_id, contact_id) do nothing;
  select * into work from private.homework_submissions s
  where s.post_id = day.post_id and s.contact_id = day.contact_id for update;
  if work.version <> p_version then return '{"status":"changed"}'; end if;
  if not private.homework_has_open_question(
    post.homework_content, post.homework_details_content, work.review_content) then
    return '{"status":"changed"}';
  end if;
  p_answers := private.homework_open_answers(p_answers, work.answers_content, work.review_content);

  select coalesce(array_agg((file #>> '{}')::uuid), '{}') into named
  from jsonb_each(p_answers) answer, jsonb_array_elements(answer.value -> 'files') file;
  perform 1 from private.homework_submission_files f where f.id = any(named)
  order by f.id for update;
  select count(*) into held from private.homework_submission_files f
  where f.id = any(named) and f.post_id = day.post_id and f.contact_id = day.contact_id
    and f.ready_at is not null and f.removing_at is null
    and p_answers -> f.item_id::text -> 'files' ? f.id::text;
  -- A file named twice, or by another question, is also refused here.
  if held <> cardinality(named) then return '{"status":"files"}'; end if;

  if p_submit then
    update private.homework_submission_files set used_at = coalesce(used_at, statement_timestamp())
    where id = any(named);
    update private.homework_submission_files f set used_at = null
    where f.post_id = day.post_id and f.contact_id = day.contact_id
      and f.used_at is not null and f.id <> all(named)
      and not exists (select from private.homework_returns r
        where r.submission_id = work.id
          and r.answers_content -> f.item_id::text -> 'files' ? f.id::text);
    update private.homework_submissions set version = version + 1, draft_content = null,
      answers_content = p_answers, submitted_at = statement_timestamp(), submitted_by = p_parent_id,
      updated_at = statement_timestamp()
    where id = work.id returning * into work;
  else
    update private.homework_submissions set version = version + 1, draft_content = p_answers,
      updated_at = statement_timestamp()
    where id = work.id returning * into work;
  end if;
  return jsonb_build_object('status', 'saved', 'version', work.version,
    'submittedAt', work.submitted_at);
end;
$$;

-- Marks every question of the work staff are looking at, and returns it. Marks
-- given again for the same work correct the last return.
create function private.return_homework(
  p_ws_id uuid, p_post_id uuid, p_contact_id uuid, p_actor uuid,
  p_submitted_at timestamptz, p_review jsonb)
returns jsonb language plpgsql volatile security definer set search_path to 'pg_catalog', 'pg_temp'
set "TimeZone" to 'UTC'
as $$
declare
  post private.user_group_posts%rowtype;
  work private.homework_submissions%rowtype;
  again boolean;
  told integer := 0;
  day record;
begin
  if p_actor is null or jsonb_typeof(p_review) is distinct from 'object' then
    raise exception 'homework_invalid' using errcode = '22023';
  end if;
  select p.* into post from private.user_group_posts p
  join public.workspace_user_groups g on g.id = p.group_id and g.ws_id = p_ws_id
  where p.id = p_post_id for share of p;
  if not found then return '{"status":"missing"}'; end if;
  select * into work from private.homework_submissions s
  where s.post_id = p_post_id and s.contact_id = p_contact_id and s.submitted_at is not null for update;
  if not found then return '{"status":"missing"}'; end if;
  if work.submitted_at is distinct from p_submitted_at
    or (select array_agg(i.item ->> 'id' order by i.item ->> 'id')
      from jsonb_array_elements(post.homework_content) i(item)
      where post.homework_details_content -> 'hand_in' ? (i.item ->> 'id'))
      is distinct from (select array_agg(id order by id) from jsonb_object_keys(p_review) id) then
    return '{"status":"changed"}';
  end if;
  if exists (
    select from jsonb_array_elements(post.homework_content) i(item)
    join jsonb_each(p_review) r(id, mark) on r.id = i.item ->> 'id'
    where jsonb_typeof(r.mark -> 'passed') is distinct from 'boolean'
      or coalesce(jsonb_typeof(r.mark -> 'comment'), '') not in ('string', 'null')
      or char_length(r.mark ->> 'comment') > 1000
      or case jsonb_typeof(r.mark -> 'score') when 'null' then false
        when 'number' then coalesce((r.mark ->> 'score')::numeric
          not between 0 and (i.item ->> 'max_score')::numeric, true)
        else true end
  ) then
    raise exception 'homework_invalid' using errcode = '22023';
  end if;

  again := coalesce(work.returned_at >= work.submitted_at, false);
  if again then
    update private.homework_returns set review_content = p_review, returned_at = statement_timestamp(),
      returned_by = p_actor
    where submission_id = work.id and submitted_at = work.submitted_at;
  else
    insert into private.homework_returns
      (submission_id, attempt, answers_content, submitted_at, review_content, returned_by)
    select work.id, count(*) + 1, work.answers_content, work.submitted_at, p_review, p_actor
    from private.homework_returns r where r.submission_id = work.id;
  end if;
  update private.homework_submissions set review_content = p_review, returned_at = statement_timestamp(),
    version = version + 1, updated_at = statement_timestamp(),
    draft_content = case when private.homework_has_open_question(
      post.homework_content, post.homework_details_content, p_review) then draft_content end
  where id = work.id;
  update private.user_group_post_checks set is_completed = is_completed
  where post_id = p_post_id and user_id = p_contact_id;

  for day in
    select v.id, v.partner, v.parent_id, r.id as release_id
    from private.parent_portal_releases r
    join private.parent_portal_verifications v on v.id = r.verification_id
    where r.post_id = p_post_id and r.revoked_at is null
      and v.contact_id = p_contact_id and v.ws_id = p_ws_id
      and exists (select from public.users u where u.id = v.parent_id)
      and exists (select from private.partner_parent_class_days(v.partner, v.parent_id, v.id, r.id))
  loop
    if again then
      delete from private.parent_portal_notices n where n.verification_id = day.id
        and n.kind = 'homework' and n.release_ids = array[day.release_id]
        and n.created_at >= work.submitted_at;
    end if;
    insert into private.parent_portal_notices
      (partner, parent_id, kind, verification_id, release_ids, updated, created_at)
    values (day.partner, day.parent_id, 'homework', day.id, array[day.release_id], again,
      statement_timestamp());
    told := told + 1;
  end loop;
  return jsonb_build_object('status', 'returned', 'returnedAt', statement_timestamp(), 'told', told);
end;
$$;

revoke all on function private.homework_has_open_question(jsonb, jsonb, jsonb),
  private.homework_open_answers(jsonb, jsonb, jsonb),
  private.count_passed_homework(),
  private.return_homework(uuid, uuid, uuid, uuid, timestamptz, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function private.return_homework(uuid, uuid, uuid, uuid, timestamptz, jsonb)
  to service_role;
revoke all on function private.parent_portal_note_release()
  from public, anon, authenticated, service_role;
revoke all on function private.parent_portal_visible_notices(text, uuid)
  from public, anon, authenticated, service_role;
revoke all on function private.read_partner_parent_hand_ins(text, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.read_partner_parent_hand_ins(text, uuid, uuid)
  to service_role;
revoke all on function private.read_partner_parent_class_day(text, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.read_partner_parent_class_day(text, uuid, uuid, uuid)
  to service_role;
revoke all on function private.save_partner_parent_homework(text, uuid, uuid, uuid, integer, jsonb, boolean)
  from public, anon, authenticated, service_role;
grant execute on function private.save_partner_parent_homework(text, uuid, uuid, uuid, integer, jsonb, boolean)
  to service_role;

commit;
