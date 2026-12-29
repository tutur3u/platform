-- Approved reports reach the parent app from the same places that email them.
-- A class post is a daily report of its own once the student's homework has
-- been ticked and that result approved, which is when its email is sent.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Reports approved before this moment are listed but not offered on their own,
-- so sharing starts with what is written from now on.
alter table private.parent_portal_partners
  add column reports_from timestamptz not null default statement_timestamp();

alter table private.parent_portal_releases
  add column post_id uuid references private.user_group_posts (id) on delete cascade,
  add constraint parent_portal_releases_post_id_verification_id_key unique (post_id, verification_id),
  drop constraint parent_portal_releases_check,
  add constraint parent_portal_releases_check
    check (num_nonnulls(report_id, attempt_id, metric_id, invoice_id, post_id) = 1);

alter table private.parent_portal_notices
  drop constraint parent_portal_notices_kind_check,
  add constraint parent_portal_notices_kind_check
    check (kind in ('report', 'daily', 'grade', 'invoice', 'announcement'));

-- Why a report cannot be shared, or null once it can.
create function private.parent_portal_report_block(p_approval public.approval_status, p_generation text)
returns text
language sql immutable parallel safe
set search_path = pg_catalog, pg_temp
as $$
  select case when p_generation = 'generating' then 'generating'
    when p_approval = 'REJECTED' then 'rejected'
    when p_approval is distinct from 'APPROVED' then 'pending'
    when p_generation is distinct from 'ready' then 'unfinished' end;
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_report_block(public.approval_status, text)
  from public, anon, authenticated, service_role;

-- Approvers decide on each student's result together with the post, so an
-- approved result also approves the pending post it belongs to.
create function private.parent_portal_daily_block(p_post public.approval_status, p_check public.approval_status)
returns text
language sql immutable parallel safe
set search_path = pg_catalog, pg_temp
as $$
  select case when p_check is null then 'not_ticked'
    when 'REJECTED' in (p_post, p_check) then 'rejected'
    when p_check = 'SKIPPED' then 'too_old'
    when p_check <> 'APPROVED' then 'pending' end;
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_daily_block(public.approval_status, public.approval_status)
  from public, anon, authenticated, service_role;

-- One class post as one family reads it, in the shape of a report's lesson, or
-- null unless this student's result was approved, however long ago. Marks are left out as they
-- are in the email: they are shared as grades or in the monthly report.
create function private.parent_portal_daily(p_post_id uuid, p_contact_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'date', (p.created_at at time zone private.parent_portal_time_zone(w.timezone))::date,
    'title', nullif(btrim(p.title), ''),
    'summary', nullif(btrim(left(p.content, 4000)), ''),
    'status', null,
    'feedback', nullif(btrim(left(k.notes, 2000)), ''),
    'homework', coalesce((select jsonb_agg(jsonb_build_object(
        'title', i.item ->> 'title',
        'description', nullif(btrim(i.item ->> 'description'), ''),
        'completed', k.homework_results #> array[i.item ->> 'id', 'completed'],
        'score', null, 'maxScore', null) order by i.ord)
      from jsonb_array_elements(p.homework_content) with ordinality i(item, ord)), '[]'::jsonb),
    'homeworkCompleted', k.is_completed)
  from private.user_group_posts p
  join private.user_group_post_checks k on k.post_id = p.id and k.user_id = p_contact_id
  join public.workspace_user_groups g on g.id = p.group_id
  join public.workspaces w on w.id = g.ws_id
  where p.id = p_post_id
    and coalesce(private.parent_portal_daily_block(p.post_approval_status, k.approval_status),
      'too_old') = 'too_old';
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_daily(uuid, uuid)
  from public, anon, authenticated, service_role;

-- What staff can offer a family.
-- tuturuuu: no-grant (internal)
CREATE OR REPLACE FUNCTION private.parent_portal_preview_source(p_partner text, p_ws_id uuid, p_verification_id uuid)
 RETURNS TABLE(kind text, source_id uuid, title text, grade text, amount text, paid_amount text, currency text, digest text, release_id uuid, release_state text, published_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
declare
  tenant text := private.parent_portal_partner_state(p_partner, p_ws_id);
begin
  if tenant = 'disabled' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  elsif tenant = 'missing' then
    return;
  end if;
  if p_verification_id is null or not exists (
    select 1 from private.parent_portal_verifications v
    where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
      and v.revoked_at is null
  ) then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;

  return query
  with family as (
    select v.* from private.parent_portal_verifications v
    where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
      and v.revoked_at is null
  ), ready as (
    select private.parent_portal_family_ready(f.id) as ok from family f
  ), learning as (
    select 'report'::text as kind, m.id, m.group_id, m.title,
      trim_scale(m.score::numeric)::text as grade, m.review_revision as revision,
      m.approved_at as src_ts
    from family f join private.external_user_monthly_reports m on m.user_id = f.contact_id
    where m.report_approval_status = 'APPROVED' and m.generation_status = 'ready'
      and m.approved_at is not null
    union all
    select 'attempt', a.id, t.course_id, t.name, trim_scale(a.score::numeric)::text, null,
      a.submitted_at
    from family f join public.course_test_attempts a on a.user_id = f.student_id
    join public.course_tests t on t.id = a.test_id
    where t.is_published and t.is_score_published and a.score is not null
      and a.submitted_at is not null
    union all
    select 'metric', m.id, m.group_id, m.name, trim_scale(mark.value::numeric)::text, null,
      mark.created_at
    from family f join public.user_group_metrics m on m.ws_id = f.ws_id
    join public.user_indicators mark on mark.indicator_id = m.id and mark.user_id = f.contact_id
    where mark.value is not null
    union all
    -- The same 60 days as the class post email, and anything already shared.
    -- The email job then marks an approved result SKIPPED. A family keeps what
    -- it has, but an edit made since has no approval and cannot be offered.
    select 'daily', p.id, p.group_id, p.title, null, null, p.created_at
    from family f join private.user_group_post_checks k on k.user_id = f.contact_id
    join private.user_group_posts p on p.id = k.post_id
    where k.approval_status in ('APPROVED', 'SKIPPED')
      and p.post_approval_status in ('APPROVED', 'PENDING')
      and (k.approval_status = 'APPROVED'
          and p.created_at > statement_timestamp() - interval '60 days'
        or exists (
          select 1 from private.parent_portal_releases r
          where r.verification_id = f.id and r.post_id = p.id and r.revoked_at is null
            and (k.approval_status = 'APPROVED' or r.source_sha256 = decode(
              private.parent_portal_records_digest(
                private.parent_portal_daily(p.id, f.contact_id)), 'hex'))))
  ), sources as (
    select x.kind, x.id, x.title, x.grade, null::text as amount, null::text as paid,
      null::text as currency, x.revision, x.src_ts,
      case x.kind when 'report' then null
        when 'daily' then decode(private.parent_portal_records_digest(
          private.parent_portal_daily(x.id, f.contact_id)), 'hex')
        else private.parent_portal_learning_sha256(x.title, x.grade) end as sha
    from learning x
    cross join family f
    join public.workspace_user_groups g on g.id = x.group_id and g.ws_id = f.ws_id
    join public.workspace_user_groups_users member
      on member.group_id = g.id and member.user_id = f.contact_id and member.role = 'STUDENT'
    where g.is_course_published and not g.archived and g.is_guest is false
      and (x.kind = 'daily' or nullif(btrim(x.title), '') is not null)
      and x.src_ts <= statement_timestamp()
    union all
    select 'invoice', i.id, null, null, a.amount, a.paid, a.currency, null,
      i.created_at,
      private.parent_portal_invoice_sha256(a.amount, a.paid, a.currency)
    from family f join public.finance_invoices i
      on i.ws_id = f.ws_id and i.customer_id = f.contact_id
    join private.workspace_wallets w on w.id = i.wallet_id and w.ws_id = f.ws_id
    join public.transaction_categories cat on cat.id = i.category_id and cat.ws_id = f.ws_id
    cross join lateral (select
      trim_scale(i.price::numeric + i.total_diff::numeric)::text as amount,
      trim_scale(i.paid_amount::numeric)::text as paid,
      upper(w.currency) as currency) a
    where w.archived_at is null and upper(w.currency) ~ '^[A-Z]{3}$'
      and i.created_at <= statement_timestamp()
  ), rel as (
    select r.*,
      case when r.report_id is not null then 'report'
        when r.attempt_id is not null then 'attempt'
        when r.metric_id is not null then 'metric'
        when r.post_id is not null then 'daily'
        else 'invoice' end as rkind,
      coalesce(r.report_id, r.attempt_id, r.metric_id, r.post_id, r.invoice_id) as sid
    from private.parent_portal_releases r
    join family f on f.id = r.verification_id
  ), offered as (
    -- Only an eligible family can be offered new items.
    select s.* from sources s
    where coalesce((select rd.ok from ready rd), false)
  ), shown as (
    select s.kind as kind, s.id as source_id, s.title as title, s.grade as grade,
      s.amount as amount, s.paid as paid_amount, s.currency as currency,
      encode(coalesce(s.sha, sha256(convert_to(s.revision::text, 'UTF8'))), 'hex') as digest,
      r.id as release_id,
      case
        when r.id is null then 'unpublished'
        when r.revoked_at is not null then 'revoked'
        when (s.kind = 'report' and r.report_revision is distinct from s.revision)
          or (s.kind <> 'report' and r.source_sha256 is distinct from s.sha)
          or r.published_at < f.verified_at or r.published_at < s.src_ts
          or r.published_by in (f.parent_id, f.student_id) then 'changed'
        else 'published'
      end as release_state,
      r.published_at as published_at
    from offered s cross join family f
    left join rel r on r.rkind = s.kind and r.sid = s.id
    union all
    select r.rkind, r.sid, d.title, null::text, null::text, null::text, null::text,
      encode(case when r.rkind = 'report'
        then sha256(convert_to(r.report_revision::text, 'UTF8'))
        else r.source_sha256 end, 'hex'),
      r.id, 'unavailable'::text, r.published_at
    from rel r
    left join lateral (
      select coalesce(
        (select m.title from private.external_user_monthly_reports m
         where r.rkind = 'report' and m.id = r.sid
           and m.user_id = (select f.contact_id from family f)),
        (select t.name from public.course_test_attempts a
         join public.course_tests t on t.id = a.test_id
         where r.rkind = 'attempt' and a.id = r.sid),
        (select um.name from public.user_group_metrics um
         where r.rkind = 'metric' and um.id = r.sid),
        (select p.title from private.user_group_posts p
         where r.rkind = 'daily' and p.id = r.sid)
      ) as title
    ) d on true
    where r.revoked_at is null
      and not exists (select 1 from offered o where o.kind = r.rkind and o.id = r.sid)
  )
  select sh.kind, sh.source_id, sh.title, sh.grade, sh.amount, sh.paid_amount,
    sh.currency, sh.digest, sh.release_id, sh.release_state, sh.published_at
  from shown sh
  order by sh.kind, sh.title nulls last, sh.source_id;
end;
$function$;

revoke all on function private.parent_portal_preview_source(text, uuid, uuid)
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create or replace function private.parent_portal_publish_reviewed(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid, p_items jsonb
) returns integer
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  family private.parent_portal_verifications%rowtype;
  src record;
  written integer := 0;
  released uuid;
  copied jsonb;
  learning_used bigint;
  invoices_used bigint;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if (select count(distinct (it.value ->> 'kind') || '/' || lower(it.value ->> 'id'))
      from jsonb_array_elements(p_items) it) <> jsonb_array_length(p_items) then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) = 'disabled' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  select * into family from private.parent_portal_verifications
  where id = p_verification_id and partner = p_partner and ws_id = p_ws_id
    and revoked_at is null
  for update;
  if not found then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  if p_actor is null or p_actor in (family.parent_id, family.student_id) then
    raise exception 'parent_portal_self_publication' using errcode = '42501';
  end if;
  if not private.parent_portal_family_ready(family.id) then
    raise exception 'parent_portal_family_unavailable' using errcode = '55000';
  end if;

  -- Serialize review with withdrawal. Compare the reviewed token while
  -- keeping the original source digest for snapshots and release reads.
  perform 1 from private.parent_portal_releases where verification_id=family.id for update;
  for src in
    with cur as materialized (
      select p.*, private.parent_portal_review_digest(p.digest, family.verified_at,
        coalesce(r.publication_version,r.id)) as reviewed
      from private.parent_portal_preview_source(p_partner, p_ws_id, p_verification_id) p
      left join private.parent_portal_releases r on r.id=p.release_id
    )
    select it.ord, it.value ->> 'digest' as want,
      lower(it.value ->> 'recordsDigest') as want_records,
      lower(it.value ->> 'detailsDigest') as want_details,
      coalesce((it.value ->> 'includeScores')::boolean, false) as scores,
      coalesce((it.value ->> 'includePosts')::boolean, false) as posts,
      coalesce((it.value ->> 'includeAttendance')::boolean, false) as attendance,
      c.kind, c.source_id, c.digest, c.reviewed, c.release_id, c.release_state
    from jsonb_array_elements(p_items) with ordinality it(value, ord)
    left join cur c
      on c.kind = it.value ->> 'kind' and c.source_id::text = lower(it.value ->> 'id')
    order by it.ord
  loop
    if src.source_id is null or src.release_state = 'unavailable' then
      raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
    end if;
    if src.reviewed is distinct from lower(src.want) then
      raise exception 'parent_portal_preview_stale' using errcode = '40001';
    end if;
    if src.kind = 'invoice' and src.want_details is not null then
      copied := private.parent_portal_invoice_details(src.source_id);
      if private.parent_portal_records_digest(copied) is distinct from src.want_details then
        raise exception 'parent_portal_preview_stale' using errcode = '40001';
      end if;
    end if;
    if src.release_state = 'published' and (
      src.kind <> 'invoice' or src.want_details is null or exists (
        select 1 from private.parent_portal_invoice_copies c
        where c.release_id = src.release_id and c.details = copied)
    ) then
      continue;
    end if;

    if src.kind = 'report' then
      insert into private.parent_portal_releases as r
        (verification_id, report_id, report_revision, published_at, published_by)
      select family.id, m.id, m.review_revision, statement_timestamp(), p_actor
      from private.external_user_monthly_reports m
      where m.id = src.source_id
        and encode(sha256(convert_to(m.review_revision::text, 'UTF8')), 'hex') = src.digest
      on conflict (report_id, verification_id) do update
        set report_revision = excluded.report_revision, published_at = excluded.published_at,
          published_by = excluded.published_by, revoked_at = null
      returning r.id into released;
      if not found then
        raise exception 'parent_portal_preview_stale' using errcode = '40001';
      end if;
      delete from private.parent_portal_report_records where release_id = released;
      if src.want_records is not null then
        copied := private.parent_portal_limit_records(
          private.parent_portal_build_report_records(src.source_id, family.id),
          src.scores, src.posts, src.attendance);
        if private.parent_portal_records_digest(copied) is distinct from src.want_records then
          raise exception 'parent_portal_preview_stale' using errcode = '40001';
        end if;
        insert into private.parent_portal_report_records (release_id, report_revision, records)
        select r.id, r.report_revision, copied
        from private.parent_portal_releases r where r.id = released;
      end if;
    elsif src.kind = 'attempt' then
      insert into private.parent_portal_releases as r
        (verification_id, attempt_id, source_sha256, published_at, published_by)
      values (family.id, src.source_id, decode(src.digest, 'hex'),
        statement_timestamp(), p_actor)
      on conflict (attempt_id, verification_id) do update
        set source_sha256 = excluded.source_sha256, published_at = excluded.published_at,
          published_by = excluded.published_by, revoked_at = null;
    elsif src.kind = 'metric' then
      insert into private.parent_portal_releases as r
        (verification_id, metric_id, source_sha256, published_at, published_by)
      values (family.id, src.source_id, decode(src.digest, 'hex'),
        statement_timestamp(), p_actor)
      on conflict (metric_id, verification_id) do update
        set source_sha256 = excluded.source_sha256, published_at = excluded.published_at,
          published_by = excluded.published_by, revoked_at = null;
    elsif src.kind = 'daily' then
      insert into private.parent_portal_releases as r
        (verification_id, post_id, source_sha256, published_at, published_by)
      values (family.id, src.source_id, decode(src.digest, 'hex'),
        statement_timestamp(), p_actor)
      on conflict (post_id, verification_id) do update
        set source_sha256 = excluded.source_sha256, published_at = excluded.published_at,
          published_by = excluded.published_by, revoked_at = null;
    else
      insert into private.parent_portal_releases as r
        (verification_id, invoice_id, source_sha256, published_at, published_by)
      values (family.id, src.source_id, decode(src.digest, 'hex'),
        statement_timestamp(), p_actor)
      on conflict (invoice_id, verification_id) do update
        set source_sha256 = excluded.source_sha256, published_at = excluded.published_at,
          published_by = excluded.published_by, revoked_at = null
      returning r.id into released;
      delete from private.parent_portal_invoice_copies where release_id = released;
      if src.want_details is not null then
        insert into private.parent_portal_invoice_copies (release_id, details)
        values (released, copied);
      end if;
    end if;
    written := written + 1;
  end loop;

  if written > 0 then
    -- Daily reports have a list of their own that shows the newest.
    select count(*) filter (where r.invoice_id is null and r.post_id is null),
      count(*) filter (where r.invoice_id is not null)
    into learning_used, invoices_used
    from private.parent_portal_releases r
    where r.verification_id = family.id and r.revoked_at is null;
    if learning_used > 50 or invoices_used > 50 then
      raise exception 'parent_portal_guardian_limit' using errcode = '54000';
    end if;
  end if;
  return written;
end;
$$;
revoke all on function private.parent_portal_publish_reviewed(text, uuid, uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;

create or replace function private.staff_parent_portal_publish_with_details(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid, p_items jsonb,
  p_include_scores boolean, p_include_posts boolean, p_include_attendance boolean
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  prior uuid[];
  detailed jsonb;
  written integer;
begin
  perform 1 from private.parent_portal_verifications v
  where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
    and v.revoked_at is null for update;
  if not found then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  select array(select r.id from private.parent_portal_releases r
    where r.verification_id = p_verification_id and r.revoked_at is null for update) into prior;
  -- Lock revoked rows too. A preview with no release must still have none.
  perform 1 from private.parent_portal_releases where verification_id = p_verification_id for update;
  if exists (
    select from jsonb_array_elements(p_items) it
    left join private.parent_portal_releases r on r.verification_id = p_verification_id
      and (it->>'id')::uuid = case it->>'kind' when 'report' then r.report_id
        when 'invoice' then r.invoice_id when 'metric' then r.metric_id when 'attempt' then r.attempt_id
        when 'daily' then r.post_id end
    where not (it ? 'expectedVersion') or (it->>'expectedVersion')::uuid is distinct from coalesce(r.publication_version,r.id)
  ) then
    raise exception 'parent_portal_preview_stale' using errcode = '40001';
  end if;
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'kind', it->>'kind', 'id', it->>'id', 'digest', it->>'digest',
    'recordsDigest', case when it->>'kind' = 'report' then it->>'attachmentDigest' end,
    'detailsDigest', case when it->>'kind' = 'invoice' then it->>'attachmentDigest' end,
    'includeScores', false, 'includePosts', p_include_posts, 'includeAttendance', p_include_attendance)))
  into detailed from jsonb_array_elements(p_items) it;
  written := private.parent_portal_publish_reviewed(p_partner, p_ws_id, p_verification_id, p_actor, detailed);
  return jsonb_build_object('published', written, 'added', coalesce((
    select jsonb_agg(jsonb_build_object('releaseId', r.id, 'version', r.publication_version))
    from private.parent_portal_releases r where r.verification_id = p_verification_id
      and r.revoked_at is null and r.id <> all(prior) and r.published_by = p_actor
  ), '[]'::jsonb));
end;
$$;
revoke all on function private.staff_parent_portal_publish_with_details(text,uuid,uuid,uuid,jsonb,boolean,boolean,boolean)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_publish_with_details(text,uuid,uuid,uuid,jsonb,boolean,boolean,boolean) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_publish_with_details(text,uuid,uuid,uuid,jsonb,boolean,boolean,boolean) to service_role;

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
revoke all on function private.parent_portal_note_release()
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
