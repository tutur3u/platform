set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Class records that accompany a published report: the period's lessons, with
-- attendance, teacher feedback and homework, and its marks. They are copied when
-- staff publish the report, so a family reads exactly what staff previewed and
-- later edits stay private until the report is published again. Each mark keeps
-- the ID of its source, so withdrawing that mark hides it here as well.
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

-- Whether staff withdrew one test or mark from a family on its own. Ending the
-- family's access withdraws everything at once; verifying the family again
-- starts afresh, so releases ended before that do not count.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_mark_withdrawn(p_verification_id uuid, p_source_id uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1 from private.parent_portal_verifications v
    join private.parent_portal_releases r on r.verification_id = v.id
    where v.id = p_verification_id and p_source_id in (r.attempt_id, r.metric_id)
      and r.revoked_at >= v.verified_at)
$$;

-- What a family would receive with one report. A class post is the teacher's
-- record of a lesson, so it joins the lesson of its day: the last one started
-- before the post was written, else the day's first. A post on a day without a
-- scheduled lesson is a lesson of its own. Staff-only text stays out:
-- attendance notes and post notes are never copied. A post counts only once it
-- is approved, and so do one student's feedback and homework results. A test
-- counts only while its score is published. A mark staff withdrew from this
-- family on its own stays out. Its comment is not copied: families read the
-- comment only while it is shared.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_build_report_records(
  p_report_id uuid, p_verification_id uuid
) returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  with report as (
    select m.user_id as contact_id, m.group_id, g.ws_id, g.name as class_name,
      p.period_start, p.period_end, p.zone, v.id as verification_id, v.student_id
    from private.external_user_monthly_reports m
    join public.workspace_user_groups g on g.id = m.group_id
    join private.parent_portal_verifications v
      on v.id = p_verification_id and v.contact_id = m.user_id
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
    -- Approvers decide on each student's result together with the post, so an
    -- approved result also approves the pending post it belongs to.
    where (p.post_approval_status = 'APPROVED'
        or (p.post_approval_status = 'PENDING' and k.post_id is not null))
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
      null::text as unit, (a.submitted_at at time zone r.zone)::date as day, a.id
    from report r
    join public.course_tests t on t.course_id = r.group_id
    join public.course_test_attempts a on a.test_id = t.id and a.user_id = r.student_id
    where t.is_published and t.is_score_published
      and a.score is not null
      and (a.submitted_at at time zone r.zone)::date between r.period_start and r.period_end
    union all
    select 'mark', i.name, trim_scale(v.value)::text, nullif(btrim(i.unit), ''),
      (v.created_at at time zone r.zone)::date, i.id
    from report r
    join public.user_group_metrics i on i.group_id = r.group_id and i.ws_id = r.ws_id
    join public.user_indicators v on v.indicator_id = i.id and v.user_id = r.contact_id
    where v.value is not null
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
    'marks', coalesce((select jsonb_agg(jsonb_build_object(
        'source', k.id, 'kind', k.kind, 'name', k.name, 'value', k.value, 'unit', k.unit,
        'date', k.day) order by k.day, k.name, k.id)
      from (select m.* from marks m where nullif(btrim(m.name), '') is not null
              and not private.parent_portal_mark_withdrawn(p_verification_id, m.id)
            order by m.day, m.name, m.id limit 100) k), '[]'::jsonb)
  )
  from report r;
$$;

-- The records without what a staff member may not see: marks and homework
-- scores, class posts (a lesson's title, summary, feedback and homework come
-- from them), and attendance. A lesson known only from the attendance roll goes
-- with the attendance.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_limit_records(
  p_records jsonb, p_scores boolean, p_posts boolean, p_attendance boolean
) returns jsonb
language sql immutable
set search_path = pg_catalog, pg_temp
as $$
  select p_records || jsonb_build_object(
    'attendance', case when p_attendance then p_records -> 'attendance' end,
    'marks', case when p_scores then p_records -> 'marks' end,
    'lessons', coalesce(case when p_posts then (
      select jsonb_agg(l.lesson
          || case when p_attendance then '{}' else '{"status": null}' end::jsonb
          || jsonb_build_object('homework', coalesce((
            select jsonb_agg(h.item || case when p_scores then '{}'
              else '{"score": null, "maxScore": null}' end::jsonb order by h.ord)
            from jsonb_array_elements(l.lesson -> 'homework') with ordinality h(item, ord)), '[]'))
        order by l.ord)
      from jsonb_array_elements(p_records -> 'lessons') with ordinality l(lesson, ord)
      where p_attendance or l.lesson - 'date' - 'status' is distinct from
        '{"title": null, "summary": null, "feedback": null, "homework": [],
          "homeworkCompleted": null}'::jsonb) end, '[]'::jsonb))
$$;

-- Saved or built records as they are read: marks withdrawn from the family are
-- gone, and a mark carries its comment only while staff share it. Staff are
-- also told which marks have a comment the family does not get.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_visible_records(
  p_records jsonb, p_verification_id uuid, p_for_staff boolean
) returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select case when jsonb_typeof(p_records -> 'marks') is distinct from 'array' then p_records
    else jsonb_set(p_records, '{marks}', coalesce((
      select jsonb_agg((k.mark - 'source') || jsonb_build_object('feedback', shared.comment)
        || case when p_for_staff then jsonb_build_object('commentNotShared',
             shared.comment is null and exists (
               select 1 from private.parent_portal_exam_comments c
               join private.parent_portal_verifications v
                 on v.id = p_verification_id and v.student_id = c.student_id
               where k.source in (c.attempt_id, c.metric_id)))
           else '{}'::jsonb end
        order by k.ord)
      from (
        select m.mark, m.ord, (m.mark ->> 'source')::uuid as source
        from jsonb_array_elements(p_records -> 'marks') with ordinality m(mark, ord)
      ) k
      left join lateral (
        select s.comment from private.parent_portal_releases r
        join private.parent_portal_shared_comments s on s.release_id = r.id
        where r.verification_id = p_verification_id and r.revoked_at is null
          and k.source in (r.attempt_id, r.metric_id)
      ) shared on true
      where not private.parent_portal_mark_withdrawn(p_verification_id, k.source)
    ), '[]'::jsonb)) end
$$;

-- tuturuuu: no-grant (internal)
create function private.parent_portal_records_digest(p_records jsonb)
returns text language sql immutable
set search_path = pg_catalog, pg_temp
as $$ select encode(sha256(convert_to(p_records::text, 'UTF8')), 'hex') $$;

-- The records staff preview before publishing one report. For a report the
-- family can already read, this is the saved copy ('saved' true, and null
-- records when it was published without any). The digest must be echoed back
-- to publish these records. 'reports' lists the scores the family can read
-- now, for the change and chart the parent app works out from them.
create function private.staff_parent_portal_report_records(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_report_id uuid,
  p_include_scores boolean, p_include_posts boolean, p_include_attendance boolean
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  item record;
  built jsonb;
  shown jsonb;
begin
  if p_include_scores is null or p_include_posts is null or p_include_attendance is null
     or p_report_id is null then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  select p.release_id, p.release_state = 'published' as shared into item
  from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id) p
  where p.kind = 'report' and p.source_id = p_report_id
    and p.release_state <> 'unavailable';
  if not found then
    raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
  end if;
  if item.shared then
    select s.records into built from private.parent_portal_report_records s
    where s.release_id = item.release_id;
  else
    built := private.parent_portal_build_report_records(p_report_id, p_verification_id);
  end if;
  built := private.parent_portal_limit_records(
    built, p_include_scores, p_include_posts, p_include_attendance);
  shown := private.parent_portal_visible_records(built, p_verification_id, true);
  return (
    select jsonb_build_object('saved', item.shared, 'records', shown,
      'digest', case when not item.shared then private.parent_portal_records_digest(built) end,
      'className', coalesce(shown -> 'className', to_jsonb(g.name)),
      'periodStart', coalesce(shown -> 'periodStart', to_jsonb(p.period_start)),
      'periodEnd', coalesce(shown -> 'periodEnd', to_jsonb(p.period_end)),
      'reports', coalesce((
        select jsonb_agg(jsonb_build_object('id', x.report -> 'id', 'className', x.report -> 'className',
          'periodStart', x.report -> 'periodStart', 'periodEnd', x.report -> 'periodEnd',
          'score', x.report -> 'score') order by x.ord)
        from private.parent_portal_verifications v
        cross join lateral jsonb_array_elements(private.read_partner_parent_reports(
          p_partner, v.parent_id, v.id) -> 'reports') with ordinality x(report, ord)
        where v.id = p_verification_id), '[]'::jsonb))
    from private.external_user_monthly_reports m
    join public.workspace_user_groups g on g.id = m.group_id
    cross join lateral private.parent_portal_report_period(m.id) p
    where m.id = p_report_id);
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
      case when p_report_id is not null then
        private.parent_portal_visible_records(s.records, p_child_id, false) end as records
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

revoke all on function
  private.parent_portal_time_zone(text),
  private.parent_portal_report_period(uuid),
  private.parent_portal_mark_withdrawn(uuid, uuid),
  private.parent_portal_build_report_records(uuid, uuid),
  private.parent_portal_limit_records(jsonb, boolean, boolean, boolean),
  private.parent_portal_visible_records(jsonb, uuid, boolean),
  private.parent_portal_records_digest(jsonb),
  private.staff_parent_portal_report_records(text, uuid, uuid, uuid, boolean, boolean, boolean),
  private.read_partner_parent_reports(text, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_report_records(text,uuid,uuid,uuid,boolean,boolean,boolean) review=service-role-parent-portal-staff-preview
grant execute on function
  private.staff_parent_portal_report_records(text, uuid, uuid, uuid, boolean, boolean, boolean)
  to service_role;
-- tuturuuu: reviewed(function-grant): private.read_partner_parent_reports(text,uuid,uuid,uuid) review=service-role-parent-portal-guardian-read
grant execute on function
  private.read_partner_parent_reports(text, uuid, uuid, uuid)
  to service_role;
