set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Class records that accompany a published report: the period's lessons, with
-- attendance, teacher feedback and homework, and its marks. They are copied when staff publish the report, so a family reads exactly what staff
-- previewed and later edits stay private until the report is published again.
-- Withdrawing the report deletes the copy.
create table private.parent_portal_report_records (
  release_id uuid primary key
    references private.parent_portal_releases(id) on delete cascade,
  report_revision bigint not null check (report_revision > 0),
  records jsonb not null check (jsonb_typeof(records) = 'object'),
  saved_at timestamptz not null default statement_timestamp()
);
alter table private.parent_portal_report_records enable row level security;
revoke all on table private.parent_portal_report_records
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create function private.parent_portal_drop_report_records()
returns trigger
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  delete from private.parent_portal_report_records where release_id = new.id;
  return null;
end;
$$;
create trigger parent_portal_drop_report_records
  after update of revoked_at on private.parent_portal_releases
  for each row when (new.revoked_at is not null)
  execute function private.parent_portal_drop_report_records();

-- A usable IANA time zone name, or Vietnam time.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_time_zone(p_zone text)
returns text
language plpgsql stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_zone is null or p_zone !~ '^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$' then
    return 'Asia/Ho_Chi_Minh';
  end if;
  perform statement_timestamp() at time zone p_zone;
  return p_zone;
exception when invalid_parameter_value then
  return 'Asia/Ho_Chi_Minh';
end;
$$;

-- The calendar period a report covers, in the workspace's own time zone, or
-- Vietnam time when none is set. A report saved without a period is filed the
-- way the Reports screen files it: days 1 to 10 belong to the previous month.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_report_period(p_report_id uuid)
returns table (period_start date, period_end date, zone text)
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(m.period_start, filed.month),
    coalesce(m.period_end, (coalesce(m.period_start, filed.month) + interval '1 month - 1 day')::date),
    z.name
  from private.external_user_monthly_reports m
  join public.workspace_user_groups g on g.id = m.group_id
  join public.workspaces w on w.id = g.ws_id
  cross join lateral (
    select private.parent_portal_time_zone(w.timezone) as name
  ) z
  cross join lateral (
    select date_trunc('month', (m.created_at at time zone z.name) - interval '10 days')::date as month
  ) filed
  where m.id = p_report_id;
$$;

-- What a family would receive with one report. A class post is the teacher's
-- record of a lesson, so it joins the lesson of its day: the last one started
-- before the post was written, else the day's first. A post on a day without a
-- scheduled lesson is a lesson of its own. Staff-only text stays out:
-- attendance notes and post notes are never copied. A post counts only once it
-- is approved, and so do one student's feedback and homework results. A test
-- counts only while its score is published. 'marks' is null when the caller
-- may not see scores.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_build_report_records(
  p_report_id uuid, p_student_id uuid, p_include_marks boolean
) returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  with report as (
    select m.user_id as contact_id, m.group_id, g.ws_id, g.name as class_name,
      p.period_start, p.period_end, p.zone
    from private.external_user_monthly_reports m
    join public.workspace_user_groups g on g.id = m.group_id
    cross join lateral private.parent_portal_report_period(m.id) p
    where m.id = p_report_id
  ), sessions as (
    select s.id, (s.starts_at at time zone r.zone)::date as day, s.starts_at,
      nullif(btrim(s.title), '') as title,
      nullif(btrim(left(s.description, 2000)), '') as description
    from report r
    join private.workspace_user_group_sessions s
      on s.group_id = r.group_id and s.ws_id = r.ws_id
    where s.status = 'scheduled' and s.starts_at <= statement_timestamp()
      and (s.starts_at at time zone r.zone)::date between r.period_start and r.period_end
  ), roll as (
    select a.session_id, a.date as day, a.status
    from report r
    join public.user_group_attendance a
      on a.group_id = r.group_id and a.user_id = r.contact_id
    where a.status in ('PRESENT', 'LATE', 'ABSENT')
  ), posts as (
    select p.id, p.created_at, d.day,
      (select s.id from sessions s where s.day = d.day
       order by s.starts_at > p.created_at,
         case when s.starts_at <= p.created_at then s.starts_at end desc,
         s.starts_at, s.id limit 1) as session_id,
      nullif(btrim(p.title), '') as title,
      nullif(btrim(left(p.content, 4000)), '') as content,
      nullif(btrim(left(k.notes, 2000)), '') as feedback,
      p.homework_content as items, k.homework_results as results, k.is_completed
    from report r
    join private.user_group_posts p on p.group_id = r.group_id
    cross join lateral (select (p.created_at at time zone r.zone)::date as day) d
    left join private.user_group_post_checks k
      on k.post_id = p.id and k.user_id = r.contact_id and k.approval_status = 'APPROVED'
    where p.post_approval_status = 'APPROVED'
      and d.day between r.period_start and r.period_end
  ), days as (
    select s.day, s.id as session_id, s.starts_at, s.title, s.description from sessions s
    union all
    -- Days with a mark or a class post but no scheduled lesson.
    select x.day, null, null, null, null
    from (
      select a.day from roll a cross join report r
      where a.session_id is null and a.day between r.period_start and r.period_end
      union
      select p.day from posts p where p.session_id is null
    ) x
    where not exists (select 1 from sessions s where s.day = x.day)
  ), lessons as (
    select d.day, d.session_id, d.starts_at,
      coalesce((select p.title from posts p
        where p.day = d.day and p.session_id is not distinct from d.session_id
          and p.title is not null order by p.created_at, p.id limit 1), d.title) as title,
      coalesce((select string_agg(p.content, chr(10) || chr(10) order by p.created_at, p.id) from posts p
        where p.day = d.day and p.session_id is not distinct from d.session_id), d.description) as summary,
      -- A lesson's own mark wins over a mark for the whole day.
      coalesce(
        (select a.status from roll a where a.session_id = d.session_id),
        (select a.status from roll a where a.session_id is null and a.day = d.day)
      ) as status,
      (select string_agg(p.feedback, chr(10) || chr(10) order by p.created_at, p.id) from posts p
        where p.day = d.day and p.session_id is not distinct from d.session_id) as feedback,
      coalesce((select jsonb_agg(jsonb_build_object(
            'title', i.item ->> 'title',
            'description', nullif(btrim(i.item ->> 'description'), ''),
            'completed', p.results #> array[i.item ->> 'id', 'completed'],
            'score', trim_scale((p.results #>> array[i.item ->> 'id', 'score'])::numeric)::text,
            'maxScore', trim_scale((i.item ->> 'max_score')::numeric)::text
          ) order by p.created_at, p.id, i.ord)
        from posts p
        cross join lateral jsonb_array_elements(p.items) with ordinality i(item, ord)
        where p.day = d.day and p.session_id is not distinct from d.session_id), '[]'::jsonb) as homework,
      -- The single tick of posts that list no items.
      (select bool_and(p.is_completed) from posts p
        where p.day = d.day and p.session_id is not distinct from d.session_id
          and p.items = '[]'::jsonb) as homework_completed
    from days d
  ), marks as (
    select 'test' as kind, t.name, trim_scale(a.score::numeric)::text as value,
      null::text as unit, (a.submitted_at at time zone r.zone)::date as day, a.id,
      (select n.comment from private.parent_portal_exam_comments n
       where n.attempt_id = a.id and n.student_id = p_student_id) as feedback
    from report r
    join public.course_tests t on t.course_id = r.group_id
    join public.course_test_attempts a on a.test_id = t.id and a.user_id = p_student_id
    where p_include_marks and t.is_published and t.is_score_published
      and a.score is not null
      and (a.submitted_at at time zone r.zone)::date between r.period_start and r.period_end
    union all
    select 'mark', i.name, trim_scale(v.value)::text, nullif(btrim(i.unit), ''),
      (v.created_at at time zone r.zone)::date, i.id,
      (select n.comment from private.parent_portal_exam_comments n
       where n.metric_id = i.id and n.student_id = p_student_id)
    from report r
    join public.user_group_metrics i on i.group_id = r.group_id and i.ws_id = r.ws_id
    join public.user_indicators v on v.indicator_id = i.id and v.user_id = r.contact_id
    where p_include_marks and v.value is not null
      and (v.created_at at time zone r.zone)::date between r.period_start and r.period_end
  )
  select jsonb_build_object(
    'className', r.class_name,
    'periodStart', r.period_start,
    'periodEnd', r.period_end,
    'attendance', (select jsonb_build_object(
      'present', count(*) filter (where l.status = 'PRESENT'),
      'late', count(*) filter (where l.status = 'LATE'),
      'absent', count(*) filter (where l.status = 'ABSENT')) from lessons l),
    'lessons', coalesce((select jsonb_agg(jsonb_build_object(
        'date', l.day, 'title', l.title, 'summary', l.summary, 'status', l.status,
        'feedback', l.feedback, 'homework', l.homework,
        'homeworkCompleted', case when l.homework = '[]'::jsonb then l.homework_completed end)
        order by l.day, l.starts_at, l.session_id)
      from (select * from lessons order by day, starts_at, session_id limit 100) l), '[]'::jsonb),
    'marks', case when p_include_marks then coalesce((select jsonb_agg(jsonb_build_object(
        'kind', k.kind, 'name', k.name, 'value', k.value, 'unit', k.unit, 'date', k.day,
        'feedback', k.feedback)
        order by k.day, k.name, k.id)
      from (select * from marks where nullif(btrim(name), '') is not null
            order by day, name, id limit 100) k), '[]'::jsonb) end
  )
  from report r;
$$;

-- tuturuuu: no-grant (internal)
create function private.parent_portal_records_digest(p_records jsonb)
returns text language sql immutable
set search_path = pg_catalog, pg_temp
as $$ select encode(sha256(convert_to(p_records::text, 'UTF8')), 'hex') $$;

-- The records staff preview before publishing one report. For a report the
-- family can already read, this is the saved copy ('saved' true, and null
-- records when it was published without any). The digest must be echoed back
-- to publish these records.
create function private.staff_parent_portal_report_records(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_report_id uuid,
  p_include_scores boolean
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  item record;
  built jsonb;
begin
  if p_include_scores is null or p_report_id is null then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  select p.release_id, p.release_state into item
  from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id) p
  where p.kind = 'report' and p.source_id = p_report_id
    and p.release_state <> 'unavailable';
  if not found then
    raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
  end if;
  if item.release_state = 'published' then
    select s.records into built from private.parent_portal_report_records s
    where s.release_id = item.release_id;
    if not p_include_scores and built is not null then
      built := built || '{"marks": null}'::jsonb;
    end if;
    return jsonb_build_object('saved', true, 'records', built, 'digest', null);
  end if;
  select private.parent_portal_build_report_records(p_report_id, v.student_id, p_include_scores)
  into built
  from private.parent_portal_verifications v where v.id = p_verification_id;
  return jsonb_build_object('saved', false, 'records', built,
    'digest', private.parent_portal_records_digest(built));
end;
$$;

-- A guardian's published reports, or one of them with its class records.
-- private.read_partner_parent_portal decides which releases the guardian may
-- read; this function only adds detail to the reports it returns.
create function private.read_partner_parent_reports(
  p_partner text, p_parent_id uuid, p_child_id uuid, p_report_id uuid default null
) returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
  with portal as materialized (
    select private.read_partner_parent_portal(p_partner, p_parent_id, p_child_id) as body
  ), reports as (
    select r.published_at, r.id, p.period_start,
      jsonb_build_object(
        'id', r.id, 'title', x.item -> 'title', 'summary', x.item -> 'result',
        'score', x.item -> 'grade', 'feedback', x.item -> 'feedback',
        'publishedAt', x.item -> 'publishedAt',
        'className', coalesce(s.records -> 'className', to_jsonb(g.name)),
        'periodStart', coalesce(s.records -> 'periodStart', to_jsonb(p.period_start)),
        'periodEnd', coalesce(s.records -> 'periodEnd', to_jsonb(p.period_end)),
        'attendance', s.records -> 'attendance'
      ) as summary,
      s.records
    from portal
    cross join lateral jsonb_array_elements(portal.body -> 'results') x(item)
    join private.parent_portal_releases r on r.id = (x.item ->> 'id')::uuid
    join private.external_user_monthly_reports m on m.id = r.report_id
    join public.workspace_user_groups g on g.id = m.group_id
    cross join lateral private.parent_portal_report_period(m.id) p
    left join private.parent_portal_report_records s
      on s.release_id = r.id and s.report_revision = r.report_revision
    where p_report_id is null or r.id = p_report_id
  )
  select case
    when p_child_id is null or jsonb_typeof(portal.body -> 'child') is distinct from 'object'
      then jsonb_build_object('child', null)
    when p_report_id is null then jsonb_build_object(
      'child', portal.body -> 'child',
      'reports', coalesce((select jsonb_agg(summary
        order by summary ->> 'periodStart' desc, published_at desc, id) from reports), '[]'::jsonb))
    else jsonb_build_object(
      'child', portal.body -> 'child',
      'report', (select summary || jsonb_build_object('records', jsonb_build_object(
          'lessons', records -> 'lessons', 'marks', records -> 'marks'))
        from reports where records is not null
        union all
        select summary || '{"records": null}'::jsonb from reports where records is null))
  end
  from portal;
$$;

-- Publish as before; a report item may also carry 'recordsDigest', the digest
-- of the class records staff previewed. The records are rebuilt here, must
-- match it, and are saved with the release. 'includeMarks' is set by the web
-- route from the caller's permissions. Without a digest the report is
-- published without class records.
create or replace function private.staff_parent_portal_publish(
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
  records jsonb;
  learning_used bigint;
  invoices_used bigint;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 100 then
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

  for src in
    with cur as materialized (
      select * from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id)
    )
    select it.ord, it.value ->> 'digest' as want,
      lower(it.value ->> 'recordsDigest') as want_records,
      coalesce((it.value ->> 'includeMarks')::boolean, false) as include_marks, c.kind, c.source_id, c.digest,
      c.release_state
    from jsonb_array_elements(p_items) with ordinality it(value, ord)
    left join cur c
      on c.kind = it.value ->> 'kind' and c.source_id::text = lower(it.value ->> 'id')
    order by it.ord
  loop
    if src.source_id is null or src.release_state = 'unavailable' then
      raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
    end if;
    if src.digest is distinct from lower(src.want) then
      raise exception 'parent_portal_preview_stale' using errcode = '40001';
    end if;
    if src.release_state = 'published' then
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
        records := private.parent_portal_build_report_records(
          src.source_id, family.student_id, src.include_marks);
        if private.parent_portal_records_digest(records) is distinct from src.want_records then
          raise exception 'parent_portal_preview_stale' using errcode = '40001';
        end if;
        insert into private.parent_portal_report_records (release_id, report_revision, records)
        select r.id, r.report_revision, records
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
    else
      insert into private.parent_portal_releases as r
        (verification_id, invoice_id, source_sha256, published_at, published_by)
      values (family.id, src.source_id, decode(src.digest, 'hex'),
        statement_timestamp(), p_actor)
      on conflict (invoice_id, verification_id) do update
        set source_sha256 = excluded.source_sha256, published_at = excluded.published_at,
          published_by = excluded.published_by, revoked_at = null;
    end if;
    written := written + 1;
  end loop;

  if written > 0 then
    select count(*) filter (where r.invoice_id is null),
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

revoke all on function
  private.parent_portal_drop_report_records(),
  private.parent_portal_time_zone(text),
  private.parent_portal_report_period(uuid),
  private.parent_portal_build_report_records(uuid, uuid, boolean),
  private.parent_portal_records_digest(jsonb),
  private.staff_parent_portal_report_records(text, uuid, uuid, uuid, boolean),
  private.read_partner_parent_reports(text, uuid, uuid, uuid),
  private.staff_parent_portal_publish(text, uuid, uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_report_records(text,uuid,uuid,uuid,boolean) review=service-role-parent-portal-staff-preview
grant execute on function
  private.staff_parent_portal_report_records(text, uuid, uuid, uuid, boolean)
  to service_role;
-- tuturuuu: reviewed(function-grant): private.read_partner_parent_reports(text,uuid,uuid,uuid) review=service-role-parent-portal-guardian-read
grant execute on function
  private.read_partner_parent_reports(text, uuid, uuid, uuid)
  to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_publish(text,uuid,uuid,uuid,jsonb) review=service-role-parent-portal-staff-write
grant execute on function
  private.staff_parent_portal_publish(text, uuid, uuid, uuid, jsonb)
  to service_role;
