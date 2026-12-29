-- Staff share reports by class, or straight from the page that emails them.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Resolve staff access again in the statement that reads or changes the data.
-- Null denotes a full manager only. The web scope can narrow, never extend it.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_staff_groups(
  p_ws_id uuid, p_actor uuid, p_kinds text[], p_requested uuid[]
) returns uuid[]
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  manager boolean := public.has_workspace_permission(p_ws_id, p_actor, 'manage_users');
  monthly boolean := public.has_workspace_permission(p_ws_id, p_actor, 'send_user_group_report_emails')
    and public.has_workspace_permission(p_ws_id, p_actor, 'view_user_groups_reports');
  daily boolean := public.has_workspace_permission(p_ws_id, p_actor, 'send_user_group_post_emails')
    and public.has_workspace_permission(p_ws_id, p_actor, 'view_user_groups_posts');
begin
  if p_actor is null or manager is null
     or (manager and public.has_workspace_permission(p_ws_id, p_actor, 'view_users_private_info') is not true)
     or (not manager and (monthly or daily) is not true)
     or exists (
       select from unnest(p_kinds) k where (case
         when k = 'posts' then public.has_workspace_permission(p_ws_id,p_actor,'view_user_groups_posts')
         when k = 'attendance' then public.has_workspace_permission(p_ws_id,p_actor,'check_user_attendance')
         when k = 'report' then monthly
         when k = 'daily' then daily
         when k in ('metric','attempt') then public.has_workspace_permission(p_ws_id, p_actor, 'view_user_groups_scores')
         when k = 'invoice' then manager and public.has_workspace_permission(p_ws_id, p_actor, 'view_invoices')
         else false end) is not true
     ) then
    raise exception 'parent_portal_forbidden' using errcode = '42501';
  end if;
  if manager then return p_requested; end if;
  return array(
    select m.group_id from public.workspace_user_linked_users l
    join public.workspace_users u on u.id = l.virtual_user_id and u.ws_id = l.ws_id
    join public.workspace_user_groups_users m on m.user_id = u.id and m.role = 'TEACHER'
    join public.workspace_user_groups g on g.id = m.group_id and g.ws_id = l.ws_id
    where l.platform_user_id = p_actor and l.ws_id = p_ws_id and u.archived is false
      and (u.archived_until is null or u.archived_until <= statement_timestamp())
      and not g.archived and g.is_guest is false
      and (p_requested is null or m.group_id = any(p_requested))
  );
end;
$$;
revoke all on function private.parent_portal_staff_groups(uuid,uuid,text[],uuid[])
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create or replace function private.parent_portal_build_report_records(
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
      k.post_id is not null as checked, p.homework_content as items, k.homework_results as results, k.is_completed
    from report r
    join private.user_group_posts p on p.group_id = r.group_id
    cross join lateral (select (p.created_at at time zone r.zone)::date as day) d
    left join private.user_group_post_checks k
      on k.post_id = p.id and k.user_id = r.contact_id and k.approval_status = 'APPROVED'
    where p.post_approval_status = 'APPROVED'
      and not exists (
        select from private.parent_portal_releases withdrawn
        where withdrawn.verification_id = p_verification_id and withdrawn.post_id = p.id
          and withdrawn.revoked_at is not null
      )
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
        || coalesce((select jsonb_build_object('postIds', jsonb_agg(
            jsonb_build_object('id', p.id, 'checked', p.checked,
              'withdrawal', (select r.daily_withdrawal from private.parent_portal_releases r
                where r.verification_id = p_verification_id and r.post_id = p.id)) order by p.id))
          from posts p where p.day = l.day and p.session_id is not distinct from l.session_id
          having count(*) > 0), '{}'::jsonb)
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

revoke all on function private.parent_portal_build_report_records(uuid, uuid)
  from public, anon, authenticated, service_role;

-- Provenance is private and must not make an attendance-only day visible.
-- tuturuuu: no-grant (internal)
create or replace function private.parent_portal_limit_records(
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
      where p_attendance or l.lesson - 'date' - 'status' - 'postIds' is distinct from
        '{"title": null, "summary": null, "feedback": null, "homework": [],
          "homeworkCompleted": null}'::jsonb) end, '[]'::jsonb))
$$;
revoke all on function private.parent_portal_limit_records(jsonb,boolean,boolean,boolean)
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create or replace function private.parent_portal_visible_records(
  p_records jsonb, p_verification_id uuid, p_for_staff boolean
) returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  -- Old copies have no postIds. Keep those lessons exactly as approved.
  -- A lesson combines several posts, so withhold the whole lesson if one
  -- source disappears, loses approval or is withdrawn from this family.
  with visible as (
    select jsonb_set(p_records, '{lessons}', coalesce((
      select jsonb_agg(l.lesson - 'postIds' order by l.ord)
      from jsonb_array_elements(p_records -> 'lessons') with ordinality l(lesson, ord)
      where not exists (
        select 1 from jsonb_array_elements(l.lesson -> 'postIds') src(post)
        where not exists (
          select 1 from private.user_group_posts p
          where p.id = (src.post ->> 'id')::uuid and p.post_approval_status = 'APPROVED'
            and (src.post ->> 'checked' = 'false' or exists (
              select from private.user_group_post_checks k
              join private.parent_portal_verifications v on v.contact_id = k.user_id
              where v.id = p_verification_id and k.post_id = p.id and k.approval_status in ('APPROVED','SKIPPED')
            ))
        ) or exists (
          select 1 from private.parent_portal_releases r
          where r.verification_id = p_verification_id and r.post_id = (src.post ->> 'id')::uuid
            and (r.revoked_at is not null
              or r.daily_withdrawal::text is distinct from src.post ->> 'withdrawal')
        )
      )
    ), '[]'::jsonb), false) as body
  )
  select case when jsonb_typeof(p_records -> 'marks') is distinct from 'array' then body
    else jsonb_set(body, '{marks}', coalesce((
      select jsonb_agg((k.mark - 'source')
        || case when live.value = k.mark ->> 'value' then '{}'::jsonb
           else jsonb_build_object('name', live.name, 'value', live.value, 'unit', live.unit) end
        || jsonb_build_object('feedback', shared.comment)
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
      join lateral (
        select t.name, trim_scale(a.score::numeric)::text as value, null::text as unit,
          t.is_published and t.is_score_published as readable
        from private.parent_portal_verifications v
        join public.course_test_attempts a on a.id = k.source and a.user_id = v.student_id
        join public.course_tests t on t.id = a.test_id
        where v.id = p_verification_id and a.score is not null
        union all
        select i.name, trim_scale(u.value::numeric)::text, nullif(btrim(i.unit), ''), true
        from private.parent_portal_verifications v
        join public.user_group_metrics i on i.id = k.source and i.ws_id = v.ws_id
        join public.user_indicators u on u.indicator_id = i.id and u.user_id = v.contact_id
        where v.id = p_verification_id and u.value is not null
      ) live on live.readable and (live.value = k.mark ->> 'value' or exists (
        select 1 from private.parent_portal_releases r
        where r.verification_id = p_verification_id and r.revoked_at is null
          and k.source in (r.attempt_id, r.metric_id)
          and r.source_sha256 = private.parent_portal_learning_sha256(live.name, live.value)))
      left join lateral (
        select s.comment from private.parent_portal_releases r
        join private.parent_portal_shared_comments s on s.release_id = r.id
        where r.verification_id = p_verification_id and r.revoked_at is null
          and k.source in (r.attempt_id, r.metric_id)
      ) shared on true
      where not private.parent_portal_mark_withdrawn(p_verification_id, k.source)
    ), '[]'::jsonb)) end
  from visible
$$;

revoke all on function private.parent_portal_visible_records(jsonb, uuid, boolean)
  from public, anon, authenticated, service_role;

-- `p_group_ids` holds the classes of staff who may not see every class. Then
-- an item that belongs to none of them is left out. `pending` names each
-- report that cannot be shared and why. `older` marks a report approved before
-- sharing began.
drop function private.staff_parent_portal_class(text, uuid, uuid, boolean, boolean, boolean, boolean, boolean);
create function private.staff_parent_portal_class(
  p_partner text, p_ws_id uuid, p_group_id uuid,
  p_include_invoices boolean, p_include_reports boolean, p_include_scores boolean,
  p_include_posts boolean default false, p_include_attendance boolean default false,
  p_include_daily boolean default null, p_group_ids uuid[] default null, p_actor uuid default null
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  zone text;
  -- Older website builds omit p_include_daily and reject extra JSON keys.
  reports_from timestamptz;
begin
  if p_include_invoices is null or p_include_reports is null or p_include_scores is null
     or p_include_posts is null or p_include_attendance is null then
    raise exception 'parent_portal_page_invalid' using errcode = '22023';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  -- The previous manager-only website omits all three new arguments.
  if p_actor is not null or p_include_daily is not null or p_group_ids is not null then
    p_group_ids := private.parent_portal_staff_groups(p_ws_id, p_actor, array_remove(array[
      case when p_include_posts then 'posts' end, case when p_include_attendance then 'attendance' end,
      case when p_include_reports then 'report' end, case when p_include_daily then 'daily' end,
      case when p_include_scores then 'metric' end, case when p_include_invoices then 'invoice' end
    ], null), p_group_ids);
  end if;
  if p_group_ids is not null and not coalesce(p_group_id = any(p_group_ids), false) then
    return '{"families":[]}'::jsonb;
  end if;
  if p_group_id is not null and not exists (
    select 1 from public.workspace_user_groups g
    where g.id = p_group_id and g.ws_id = p_ws_id and not g.archived and g.is_guest is false
  ) then
    raise exception 'parent_portal_class_unavailable' using errcode = 'P0002';
  end if;
  select private.parent_portal_time_zone(w.timezone) into zone
  from public.workspaces w where w.id = p_ws_id;
  select p.reports_from into reports_from
  from private.parent_portal_partners p where p.partner = p_partner;

  return (
    with links as materialized (
      select l.id, l.student_workspace_user_id as contact_id, l.accepted_at, l.parent_user_id
      from public.tulearn_parent_student_links l
      where l.ws_id = p_ws_id and l.status = 'active' and l.revoked_at is null
        and l.accepted_at is not null
    ), pupils as materialized (
      select c.id, coalesce(nullif(btrim(c.display_name), ''), nullif(btrim(c.full_name), '')) as name,
        array(select pc.group_id from private.parent_portal_classes(p_ws_id, c.id) pc) as groups
      from public.workspace_users c
      where c.ws_id = p_ws_id and case when p_group_id is null
        then c.id in (select l.contact_id from links l)
          and not exists (select 1 from private.parent_portal_classes(p_ws_id, c.id))
        else c.id in (select member.user_id from public.workspace_user_groups_users member
            where member.group_id = p_group_id and member.role = 'STUDENT')
          and c.archived is false and (c.archived_until is null or c.archived_until <= statement_timestamp()) end
    ), families as materialized (
      select p.id as contact_id, p.name as child_name, p.groups, l.id as link_id,
        l.parent_user_id as parent_id, nullif(btrim(u.display_name), '') as parent_name,
        v.id as verification_id, v.revoked_at, v.student_id,
        case when v.revoked_at is null then v.id end as active_id,
        l.id is not null and private.parent_portal_link_ready(p_ws_id, l.id) as eligible
      from pupils p
      left join links l on l.contact_id = p.id
      left join public.users u on u.id = l.parent_user_id
      left join private.parent_portal_verifications v on v.link_id = l.id
        and v.partner = p_partner and v.ws_id = p_ws_id and v.accepted_at = l.accepted_at
    )
    select jsonb_build_object('families', coalesce(jsonb_agg(jsonb_build_object(
      'contactId', f.contact_id, 'childName', f.child_name, 'linkId', f.link_id,
      'parentId', f.parent_id, 'parentName', f.parent_name,
      'verificationId', f.active_id, 'revoked', f.revoked_at is not null,
      'eligible', f.eligible,
      'learningUsed', case when p_group_ids is null and p_include_reports and p_include_scores then used.learning end,
      'invoicesUsed', case when p_include_invoices then used.invoices end,
      'items', coalesce(found.items, '[]'::jsonb),
      'pending', coalesce(waiting.reports, '[]'::jsonb)
    ) order by lower(f.child_name) nulls last, f.contact_id, f.link_id), '[]'::jsonb))
    from families f
    left join lateral (
      select count(*) filter (where r.invoice_id is null and r.post_id is null) as learning,
        count(*) filter (where r.invoice_id is not null) as invoices
      from private.parent_portal_releases r
      where r.verification_id = f.active_id and r.revoked_at is null
    ) used on true
    left join lateral (
      select private.staff_parent_portal_shared_copies(p_partner, p_ws_id, f.active_id,
        p_include_scores, p_include_invoices) as by_release
    ) copies on f.active_id is not null
    left join lateral (
      select jsonb_agg(jsonb_build_object(
        'kind', i.kind, 'source_id', i.source_id, 'title', i.title, 'grade', i.grade,
        'amount', i.amount, 'paid_amount', i.paid_amount, 'currency', i.currency,
        'digest', i.digest,
        'release_id', i.release_id,
        'expectedVersion', (select coalesce(r.publication_version,r.id) from private.parent_portal_releases r
          where r.id = i.release_id), 'release_state', i.release_state,
        'published_at', i.published_at, 'invoice_created_at', inv.created_at,
        'result', case when i.release_state <> 'unavailable' then nullif(btrim(report.content), '') end,
        'feedback', case when i.kind <> 'report' then note.comment
          when i.release_state <> 'unavailable' then nullif(btrim(report.feedback), '') end,
        'attachment', case when i.kind = 'report' then
          private.parent_portal_visible_records(attachment.content, active.id, true)
          else attachment.content end,
        'attachmentDigest', private.parent_portal_records_digest(attachment.content),
        'shared_comment', copies.by_release -> i.release_id::text ->> 'comment',
        'shared_details', copies.by_release -> i.release_id::text ->> 'details',
        'month', to_char(coalesce(
          (select period.period_start::timestamp from private.parent_portal_report_period(report.id) period),
          a.submitted_at at time zone zone, mark.created_at at time zone zone,
          post.created_at at time zone zone, inv.created_at at time zone zone), 'YYYY-MM'),
        'day', (post.created_at at time zone zone)::date,
        'older', coalesce(report.approved_at, tick.approved_at) < reports_from is true,
        'homework', i.kind = 'metric' and (private.parent_portal_is_homework(i.title) or exists (
          select 1 from private.user_group_metric_category_links cl
          join private.user_group_metric_categories cat on cat.id = cl.category_id
          where cl.metric_id = i.source_id and private.parent_portal_is_homework(cat.name))),
        'seen', i.release_state = 'published' and exists (
          select 1 from private.parent_portal_notices n
          where n.verification_id = f.active_id and i.release_id = any(n.release_ids)
            and n.read_at is not null)
      ) - (case when p_include_daily is null then array['day','older','result'] else array[]::text[] end)
        order by i.kind, i.title nulls last, i.source_id) as items
      from (select f.active_id as id where f.active_id is not null) active
      cross join lateral private.staff_parent_portal_preview(p_partner, p_ws_id, active.id) i
      left join private.external_user_monthly_reports report
        on i.kind = 'report' and report.id = i.source_id and report.user_id = f.contact_id
      left join public.course_test_attempts a on i.kind = 'attempt' and a.id = i.source_id
      left join public.course_tests test on test.id = a.test_id
      left join public.user_group_metrics metric
        on i.kind = 'metric' and metric.id = i.source_id
      left join public.user_indicators mark
        on mark.indicator_id = metric.id and mark.user_id = f.contact_id
      left join private.user_group_posts post on i.kind = 'daily' and post.id = i.source_id
      left join private.user_group_post_checks tick
        on tick.post_id = post.id and tick.user_id = f.contact_id
      left join public.finance_invoices inv
        on i.kind = 'invoice' and inv.id = i.source_id and inv.ws_id = p_ws_id
        and inv.customer_id = f.contact_id
      -- Class marks are selected individually. Never include them again in a report.
      left join lateral (select case
        when i.release_state = 'unavailable' then null
        when i.kind = 'invoice' and p_include_invoices then private.parent_portal_invoice_details(inv.id)
        when i.kind = 'report' and p_include_reports and i.release_state <> 'published' then
          private.parent_portal_limit_records(private.parent_portal_build_report_records(report.id, active.id),
            false, p_include_posts, p_include_attendance)
        end as content) attachment on true
      left join private.parent_portal_exam_comments note
        on i.kind in ('attempt', 'metric') and i.release_state <> 'unavailable'
        and note.student_id = f.student_id
        and i.source_id = coalesce(note.attempt_id, note.metric_id)
      cross join lateral (select case when i.kind = 'invoice'
        then array(select ig.user_group_id from public.finance_invoice_user_groups ig
          where ig.invoice_id = inv.id)
        else array[coalesce(report.group_id, test.course_id, metric.group_id, post.group_id)] end as groups) owner
      where case i.kind when 'invoice' then p_include_invoices
          when 'report' then p_include_reports when 'daily' then p_include_daily
          else p_include_scores end
        and (p_group_id = any(owner.groups)
          or (p_group_ids is null and not owner.groups && f.groups))
    ) found on true
    left join lateral (
      select jsonb_agg(jsonb_build_object('kind', w.kind, 'id', w.id, 'title', w.title,
        'month', to_char(w.day, 'YYYY-MM'), 'day', case when w.kind = 'daily' then w.day end,
        'reason', w.reason) - (case when p_include_daily is null then array['kind','day','reason']
          else array[]::text[] end) order by w.day desc, w.title, w.id) as reports
      from (
      select 'report' as kind, m.id, m.title::text as title, period.period_start as day,
        private.parent_portal_report_block(m.report_approval_status, m.generation_status) as reason
      from private.external_user_monthly_reports m
      left join lateral private.parent_portal_report_period(m.id) period on true
      where p_include_reports and m.user_id = f.contact_id and m.group_id = p_group_id
        and nullif(btrim(m.title), '') is not null
      union all
      select 'daily', p.id, nullif(btrim(p.title), ''), (p.created_at at time zone zone)::date,
        private.parent_portal_daily_block(p.post_approval_status, k.approval_status)
      from private.user_group_posts p
      join private.user_group_post_checks k on k.post_id = p.id and k.user_id = f.contact_id
      where p_include_daily and p.group_id = p_group_id
        and p.created_at between statement_timestamp() - interval '60 days' and statement_timestamp()
      ) w where w.reason <> 'too_old' and (p_include_daily is not null or w.reason = 'pending')
    ) waiting on true
  );
end;
$$;

revoke all on function private.staff_parent_portal_class(text, uuid, uuid, boolean, boolean, boolean, boolean, boolean, boolean, uuid[],uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_class(text,uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,uuid[],uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_class(text, uuid, uuid, boolean, boolean, boolean, boolean, boolean, boolean, uuid[],uuid) to service_role;

-- The class records of one report. The family's other reports beside it are
-- limited to the classes in `p_group_ids`.
drop function private.staff_parent_portal_report_records(text, uuid, uuid, uuid, boolean, boolean, boolean);
create function private.staff_parent_portal_report_records(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_report_id uuid,
  p_include_scores boolean, p_include_posts boolean, p_include_attendance boolean,
  p_group_ids uuid[] default null, p_actor uuid default null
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
  if p_actor is not null or p_group_ids is not null then
    p_group_ids := private.parent_portal_staff_groups(p_ws_id,p_actor,array_remove(array['report',
      case when p_include_scores then 'metric' end, case when p_include_posts then 'posts' end,
      case when p_include_attendance then 'attendance' end],null),p_group_ids);
  end if;
  if p_group_ids is not null and not private.parent_portal_items_in_groups(
    p_partner,p_ws_id,p_verification_id,
    jsonb_build_array(jsonb_build_object('kind','report','id',p_report_id)),p_group_ids) then
    raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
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
          'score', case when p_include_scores then x.report -> 'score' end) order by x.ord)
        from private.parent_portal_verifications v
        cross join lateral jsonb_array_elements(private.read_partner_parent_reports(
          p_partner, v.parent_id, v.id) -> 'reports') with ordinality x(report, ord)
        where v.id = p_verification_id and (p_group_ids is null or exists (
          select 1 from private.parent_portal_releases r
          join private.external_user_monthly_reports own on own.id = r.report_id
          join private.parent_portal_classes(v.ws_id,v.contact_id) enrolled on enrolled.group_id = own.group_id
          where r.id = (x.report ->> 'id')::uuid and own.group_id = any(p_group_ids)))), '[]'::jsonb))
    from private.external_user_monthly_reports m
    join public.workspace_user_groups g on g.id = m.group_id
    cross join lateral private.parent_portal_report_period(m.id) p
    where m.id = p_report_id);
end;
$$;
revoke all on function private.staff_parent_portal_report_records(text, uuid, uuid, uuid, boolean, boolean, boolean, uuid[],uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_report_records(text,uuid,uuid,uuid,boolean,boolean,boolean,uuid[],uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_report_records(text, uuid, uuid, uuid, boolean, boolean, boolean, uuid[],uuid) to service_role;

-- One daily report as staff preview it for a family.
create function private.staff_parent_portal_daily(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_post_id uuid, p_actor uuid, p_group_ids uuid[]
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  lesson jsonb;
begin
  p_group_ids := private.parent_portal_staff_groups(p_ws_id,p_actor,array['daily'],p_group_ids);
  if p_group_ids is not null and not private.parent_portal_items_in_groups(
    p_partner,p_ws_id,p_verification_id,
    jsonb_build_array(jsonb_build_object('kind','daily','id',p_post_id)),p_group_ids) then
    raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
  end if;
  select private.parent_portal_daily(p.source_id, v.contact_id) into lesson
  from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id) p
  join private.parent_portal_verifications v on v.id = p_verification_id
  where p.kind = 'daily' and p.source_id = p_post_id and p.release_state <> 'unavailable';
  if lesson is null then
    raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
  end if;
  return lesson;
end;
$$;
revoke all on function private.staff_parent_portal_daily(text, uuid, uuid, uuid,uuid,uuid[])
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_daily(text,uuid,uuid,uuid,uuid,uuid[]) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_daily(text, uuid, uuid, uuid,uuid,uuid[]) to service_role;

-- Whether every item, or every release, belongs to a class in `p_group_ids`,
-- for staff who may only share within their own classes.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_items_in_groups(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_items jsonb, p_group_ids uuid[]
) returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(bool_and(coalesce(
    (p_group_ids is null or exists (
      select from private.parent_portal_classes(v.ws_id, v.contact_id) enrolled
      join public.workspace_users pupil on pupil.id = enrolled.contact_id and pupil.ws_id = v.ws_id
      where (pupil.archived_until is null or pupil.archived_until <= statement_timestamp())
        and enrolled.group_id = any(owner.groups) and enrolled.group_id = any(p_group_ids)
    ))
    and (not (it.value ? 'releaseId') or (r.id is not null
      and (it.value -> 'allowedKinds') ? item.kind)), false)), false)
  from private.parent_portal_verifications v
  cross join lateral jsonb_array_elements(p_items) it(value)
  left join private.parent_portal_releases r
    on r.id = (it.value ->> 'releaseId')::uuid and r.verification_id = v.id and r.revoked_at is null
  cross join lateral (select case when r.id is null then it.value ->> 'kind'
      when r.report_id is not null then 'report' when r.attempt_id is not null then 'attempt'
      when r.metric_id is not null then 'metric' when r.post_id is not null then 'daily'
      else 'invoice' end as kind,
    coalesce(r.report_id, r.attempt_id, r.metric_id, r.post_id, r.invoice_id,
      (it.value ->> 'id')::uuid) as id) item
  cross join lateral (select case item.kind
    when 'report' then array(select m.group_id from private.external_user_monthly_reports m
      where m.id = item.id and m.user_id = v.contact_id)
    when 'daily' then array(select p.group_id from private.user_group_posts p
      where p.id = item.id and (r.id is not null or exists (
        select from private.user_group_post_checks k where k.post_id = p.id and k.user_id = v.contact_id
      )))
    when 'attempt' then array(select t.course_id from public.course_test_attempts a
      join public.course_tests t on t.id = a.test_id
      where a.id = item.id and a.user_id = v.student_id)
    when 'metric' then array(select m.group_id from public.user_group_metrics m
      where m.id = item.id and m.ws_id = v.ws_id)
    when 'invoice' then array(select ig.user_group_id from public.finance_invoice_user_groups ig
      join public.finance_invoices i on i.id = ig.invoice_id
      where i.id = item.id and i.ws_id = v.ws_id and i.customer_id = v.contact_id) end as groups) owner
  where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
    and v.revoked_at is null;
$$;
revoke all on function private.parent_portal_items_in_groups(text, uuid, uuid, jsonb, uuid[])
  from public, anon, authenticated, service_role;
-- Resolve the live assignment before reading family or release state.
-- The supplied groups and allowed kinds only narrow database authority.
create function private.staff_parent_portal_within(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_items jsonb, p_group_ids uuid[], p_actor uuid
) returns boolean
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  scope uuid[];
  kinds text[];
begin
  scope := private.parent_portal_staff_groups(p_ws_id,p_actor,'{}',p_group_ids);
  if cardinality(scope) = 0 or jsonb_typeof(p_items) is distinct from 'array' then
    return false;
  end if;
  select array_agg(distinct case when it ? 'releaseId' then
    case when r.report_id is not null then 'report' when r.post_id is not null then 'daily'
      when r.metric_id is not null then 'metric' when r.attempt_id is not null then 'attempt'
      when r.invoice_id is not null then 'invoice' end
    else it ->> 'kind' end) into kinds
  from jsonb_array_elements(p_items) it
  left join private.parent_portal_releases r on r.id = (it ->> 'releaseId')::uuid
    and r.verification_id = p_verification_id and r.revoked_at is null;
  scope := private.parent_portal_staff_groups(p_ws_id,p_actor,kinds,scope);
  return private.parent_portal_items_in_groups(p_partner,p_ws_id,p_verification_id,p_items,scope);
exception when insufficient_privilege then
  return false;
end;
$$;
revoke all on function private.staff_parent_portal_within(text,uuid,uuid,jsonb,uuid[],uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_within(text,uuid,uuid,jsonb,uuid[],uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_within(text,uuid,uuid,jsonb,uuid[],uuid) to service_role;

-- Where the reports of one page stand with the parents: `reason` says why one
-- cannot be sent, and `families` lists each verified parent with what they
-- have. Items outside the workspace or `p_group_ids` are left out. Marks are
-- shared one by one in the parent portal, so the class records that go with a
-- monthly report leave them out. The digest of an item covers its text, those
-- records and what each family has now, so any change since then stops a send.
create function private.staff_parent_portal_targets(
  p_partner text, p_ws_id uuid, p_items jsonb, p_actor uuid, p_group_ids uuid[] default null,
  p_include_posts boolean default false, p_include_attendance boolean default false
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 200 then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if p_include_posts is null or p_include_attendance is null then
    raise exception 'parent_portal_page_invalid' using errcode = '22023';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  p_group_ids := private.parent_portal_staff_groups(p_ws_id,p_actor,
    array(select distinct i ->> 'kind' from jsonb_array_elements(p_items) i)
    || array_remove(array[case when p_include_posts then 'posts' end,
      case when p_include_attendance then 'attendance' end],null),p_group_ids);
  return (
    with wanted as (
      select distinct it.value ->> 'kind' as kind, (it.value ->> 'id')::uuid as id,
        (it.value ->> 'contactId')::uuid as contact_id
      from jsonb_array_elements(p_items) it
      where it.value ->> 'kind' <> 'daily' or exists (select from private.parent_portal_partners flag
        where flag.partner = p_partner and flag.ws_id = p_ws_id and flag.daily_enabled)
    ), sources as materialized (
      select w.kind, w.id, m.user_id as contact_id, m.group_id, m.review_revision as revision,
        m.approved_at,
        private.parent_portal_report_block(m.report_approval_status, m.generation_status) as block,
        encode(sha256(convert_to(m.review_revision::text, 'UTF8')), 'hex') as digest
      from wanted w join private.external_user_monthly_reports m
        on w.kind = 'report' and m.id = w.id and m.user_id = w.contact_id
      union all
      select w.kind, w.id, w.contact_id, p.group_id, null, null,
        coalesce(private.parent_portal_daily_block(p.post_approval_status, k.approval_status),
          case when p.created_at <= statement_timestamp() - interval '60 days' then 'too_old' end),
        private.parent_portal_records_digest(private.parent_portal_daily(p.id, w.contact_id))
      from wanted w join private.user_group_posts p on w.kind = 'daily' and p.id = w.id
      left join private.user_group_post_checks k on k.post_id = p.id and k.user_id = w.contact_id
    ), placed as materialized (
      select s.*, coalesce(nullif(btrim(c.display_name), ''), nullif(btrim(c.full_name), '')) as child_name,
        g.is_course_published and not g.archived and g.is_guest is false as open
      from sources s
      join public.workspace_user_groups g on g.id = s.group_id and g.ws_id = p_ws_id
      join public.workspace_users c on c.id = s.contact_id and c.ws_id = p_ws_id
      where (p_group_ids is null or s.group_id = any(p_group_ids))
        and c.archived is false and (c.archived_until is null or c.archived_until <= statement_timestamp())
        and exists (
          select 1 from public.workspace_user_groups_users member
          where member.group_id = g.id and member.user_id = s.contact_id and member.role = 'STUDENT'
        )
    ), links as materialized (
      select l.student_workspace_user_id as contact_id, v.id as verification_id, v.verified_at,
        v.parent_id, v.student_id, nullif(btrim(u.display_name), '') as parent_name,
        private.parent_portal_link_ready(p_ws_id, l.id) as eligible
      from public.tulearn_parent_student_links l
      left join public.users u on u.id = l.parent_user_id
      left join private.parent_portal_verifications v on v.link_id = l.id and v.partner = p_partner
        and v.ws_id = p_ws_id and v.accepted_at = l.accepted_at and v.revoked_at is null
      where l.ws_id = p_ws_id and l.status = 'active' and l.revoked_at is null
        and l.accepted_at is not null
        and l.student_workspace_user_id in (select p.contact_id from placed p)
    )
    select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object(
      'kind', p.kind, 'id', p.id, 'contactId', p.contact_id, 'childName', p.child_name,
      'digest', case when p.digest is not null then private.parent_portal_records_digest(
        jsonb_build_array(p.digest, found.reviewed)) end,
      'reason', coalesce(p.block, case when not p.open then 'class_hidden'
        when found.links = 0 then 'no_parent' when found.verified = 0 then 'not_verified'
        when found.families = '[]'::jsonb then 'ineligible' end),
      'families', found.families) order by p.child_name nulls last, p.id, p.contact_id), '[]'::jsonb))
    from placed p
    cross join lateral (
      select count(*) as links, count(l.verification_id) as verified,
        jsonb_agg(jsonb_build_array(l.verification_id, token.digest, copy.digest)
          order by l.verification_id) filter (where l.verification_id is not null and l.eligible) as reviewed,
        coalesce(jsonb_agg(jsonb_build_object('verificationId', l.verification_id,
          'digest', token.digest, 'attachmentDigest', copy.digest,
          'expectedVersion', coalesce(r.publication_version, r.id),
          'parentName', l.parent_name, 'state', standing.state) order by l.parent_name nulls last, l.verification_id)
          filter (where l.verification_id is not null and l.eligible), '[]'::jsonb) as families
      from links l
      left join private.parent_portal_releases r on r.verification_id = l.verification_id
        and p.id = case p.kind when 'report' then r.report_id else r.post_id end
      cross join lateral (select private.parent_portal_review_digest(
        p.digest, l.verified_at, coalesce(r.publication_version, r.id)) as digest) token
      cross join lateral (select case when r.id is null or r.revoked_at is not null then 'new'
            when p.block <> 'too_old' or not p.open
              or r.report_revision is distinct from p.revision
              or (p.kind = 'daily' and r.source_sha256 is distinct from decode(p.digest, 'hex'))
              or r.published_at < greatest(l.verified_at, p.approved_at)
              or r.published_by in (l.parent_id, l.student_id) then 'changed'
            when exists (select 1 from private.parent_portal_notices n
              where n.verification_id = l.verification_id and r.id = any(n.release_ids)
                and n.read_at is not null) then 'seen'
            else 'sent' end as state) standing
      left join lateral (select private.parent_portal_records_digest(private.parent_portal_limit_records(
          private.parent_portal_build_report_records(p.id, l.verification_id),
          false, p_include_posts, p_include_attendance)) as digest
        where p.kind = 'report' and p.block is null and p.open and l.eligible
          and l.verification_id is not null and standing.state in ('new', 'changed')) copy on true
      where l.contact_id = p.contact_id
    ) found
  );
end;
$$;
revoke all on function private.staff_parent_portal_targets(text, uuid, jsonb,uuid, uuid[], boolean, boolean)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_targets(text,uuid,jsonb,uuid,uuid[],boolean,boolean) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_targets(text, uuid, jsonb,uuid, uuid[], boolean, boolean) to service_role;

create or replace function private.staff_parent_portal_revoke_release(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_release_id uuid, p_actor uuid
) returns void
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if not private.staff_parent_portal_within(p_partner,p_ws_id,p_verification_id,
      jsonb_build_array(jsonb_build_object('releaseId',p_release_id,
        'allowedKinds',array['report','daily','attempt','metric','invoice'])),null,p_actor) then
    raise exception 'parent_portal_release_unavailable' using errcode = 'P0002';
  end if;
  update private.parent_portal_releases r
  set revoked_at = statement_timestamp(),
      -- Re-sending clears revoked_at, but cannot revive an older monthly copy.
      daily_withdrawal = case when r.post_id is not null then gen_random_uuid() end
  from private.parent_portal_verifications v
  where r.id = p_release_id and r.verification_id = v.id and v.id = p_verification_id
    and v.partner = p_partner and v.ws_id = p_ws_id and v.revoked_at is null and r.revoked_at is null;
  if not found then
    raise exception 'parent_portal_release_unavailable' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function private.staff_parent_portal_revoke_release(text,uuid,uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_revoke_release(text,uuid,uuid,uuid,uuid) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_revoke_release(text,uuid,uuid,uuid,uuid) to service_role;

create or replace function private.staff_parent_portal_undo_release(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_release_id uuid, p_actor uuid, p_version uuid
) returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if not private.staff_parent_portal_within(p_partner,p_ws_id,p_verification_id,
      jsonb_build_array(jsonb_build_object('releaseId',p_release_id,
        'allowedKinds',array['report','daily','attempt','metric','invoice'])),null,p_actor) then
    raise exception 'parent_portal_undo_unconfirmed' using errcode = '42501';
  end if;
  perform 1 from private.parent_portal_releases r where r.id = p_release_id
    and r.verification_id = p_verification_id and r.publication_version = p_version
    and r.published_by = p_actor and r.revoked_at is null for update;
  if not found then
    raise exception 'parent_portal_preview_stale' using errcode = 'PT409';
  end if;
  perform private.staff_parent_portal_revoke_release(p_partner,p_ws_id,p_verification_id,p_release_id,p_actor);
exception when no_data_found then
  -- Older websites treat P0002 as a confirmed undo, even on a lost assignment.
  raise exception 'parent_portal_undo_unconfirmed' using errcode = '42501';
end;
$$;
revoke all on function private.staff_parent_portal_undo_release(text,uuid,uuid,uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_undo_release(text,uuid,uuid,uuid,uuid,uuid) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_undo_release(text,uuid,uuid,uuid,uuid,uuid) to service_role;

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
    where exists (select from private.parent_portal_partners flag
        where flag.partner = p_partner and flag.ws_id = p_ws_id and flag.daily_enabled)
      and k.approval_status in ('APPROVED', 'SKIPPED')
      and p.post_approval_status = 'APPROVED'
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
  if exists (
    select from jsonb_array_elements(p_items) it
    where it ?| array['releaseId','allowedKinds']
      or exists (select from unnest(array['includeScores','includePosts','includeAttendance']) flag
        where it ? flag and jsonb_typeof(it -> flag) is distinct from 'boolean')
  ) then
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
  if not private.parent_portal_items_in_groups(p_partner,p_ws_id,p_verification_id,p_items,
    private.parent_portal_staff_groups(p_ws_id,p_actor,
      array(select i ->> 'kind' from jsonb_array_elements(p_items) i
        union select 'posts' from jsonb_array_elements(p_items) i where i ->> 'includePosts' = 'true'
        union select 'attendance' from jsonb_array_elements(p_items) i where i ->> 'includeAttendance' = 'true'
        union select 'metric' from jsonb_array_elements(p_items) i where i ->> 'includeScores' = 'true'),null)) then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  if not private.parent_portal_family_ready(family.id) then
    raise exception 'parent_portal_family_unavailable' using errcode = '55000';
  end if;

  -- Serialize review with withdrawal. Compare the reviewed token while
  -- keeping the original source digest for snapshots and release reads.
  perform 1 from private.parent_portal_releases where verification_id=family.id for update;
  if exists (select from jsonb_array_elements(p_items) it where it ->> 'kind' = 'daily')
     and not exists (select from private.parent_portal_partners flag
       where flag.partner = p_partner and flag.ws_id = p_ws_id and flag.daily_enabled) then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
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
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  -- A stale version must not disclose whether an unrelated family is active.
  if exists (
    select from jsonb_array_elements(p_items) it
    where it ?| array['releaseId','allowedKinds']
      or exists (select from unnest(array['includeScores','includePosts','includeAttendance']) flag
        where it ? flag and jsonb_typeof(it -> flag) is distinct from 'boolean')
  ) then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if p_include_scores is null
     or p_include_posts is null or p_include_attendance is null then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if not private.parent_portal_items_in_groups(p_partner,p_ws_id,p_verification_id,p_items,
    private.parent_portal_staff_groups(p_ws_id,p_actor,
      array(select distinct i ->> 'kind' from jsonb_array_elements(p_items) i),null)) then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  perform 1 from private.parent_portal_verifications v
  where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
    and v.revoked_at is null for update;
  if not found then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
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

create or replace function private.staff_parent_portal_comment(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid,
  p_kind text, p_source_id uuid, p_comment text
) returns text
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  family private.parent_portal_verifications%rowtype;
  cleaned text := nullif(btrim(p_comment), '');
begin
  if p_kind is null or p_kind not in ('attempt', 'metric') or p_source_id is null
     or char_length(cleaned) > 2000 then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) = 'missing' then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  elsif private.parent_portal_partner_state(p_partner, p_ws_id) = 'disabled' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  if public.has_workspace_permission(p_ws_id,p_actor,'update_user_groups_scores') is not true then
    raise exception 'parent_portal_forbidden' using errcode = '42501';
  end if;
  if not private.staff_parent_portal_within(p_partner,p_ws_id,p_verification_id,
       jsonb_build_array(jsonb_build_object('kind',p_kind,'id',p_source_id)),null,p_actor) then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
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
  if not exists (
    select 1 from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id) p
    where p.kind = p_kind and p.source_id = p_source_id and p.release_state <> 'unavailable'
  ) then
    raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
  end if;

  if p_kind = 'metric' then
    if exists (select from private.parent_portal_unresolved_feedback where metric_id = p_source_id
      and student_id = family.student_id and ws_id = p_ws_id) then
      raise exception 'metric_feedback_pending' using errcode = 'PT409';
    end if;
    perform 1 from public.user_indicators where indicator_id=p_source_id and user_id=family.contact_id for update;
    if not found then raise exception 'parent_portal_source_unavailable' using errcode='P0002'; end if;
    if cleaned is null then
      delete from private.teach_mark_feedback where indicator_id=p_source_id and user_id=family.contact_id;
    else
      insert into private.teach_mark_feedback values(family.contact_id,p_source_id,cleaned)
        on conflict(user_id,indicator_id) do update set feedback=excluded.feedback;
    end if;
  elsif cleaned is null then
    delete from private.parent_portal_attempt_comments c
    where c.student_id = family.student_id and c.attempt_id = p_source_id;
  else
    insert into private.parent_portal_attempt_comments
      (ws_id, student_id, attempt_id, comment, updated_by)
    values (p_ws_id, family.student_id, p_source_id, cleaned, p_actor)
    on conflict (attempt_id, student_id) do update
      set comment = excluded.comment, updated_by = excluded.updated_by,
        updated_at = statement_timestamp();
  end if;
  return cleaned;
end;
$$;
revoke all on function private.staff_parent_portal_comment(text,uuid,uuid,uuid,text,uuid,text) from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_comment(text,uuid,uuid,uuid,text,uuid,text) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_comment(text,uuid,uuid,uuid,text,uuid,text) to service_role;

create or replace function private.staff_parent_portal_share_comment(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid,
  p_kind text, p_source_id uuid, p_comment text
) returns text
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  family private.parent_portal_verifications%rowtype;
  released uuid;
begin
  if p_kind is null or p_kind not in ('attempt', 'metric') or p_source_id is null then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) = 'missing' then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  elsif private.parent_portal_partner_state(p_partner, p_ws_id) = 'disabled' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  if public.has_workspace_permission(p_ws_id,p_actor,'update_user_groups_scores') is not true then
    raise exception 'parent_portal_forbidden' using errcode = '42501';
  end if;
  if not private.staff_parent_portal_within(p_partner,p_ws_id,p_verification_id,
       jsonb_build_array(jsonb_build_object('kind',p_kind,'id',p_source_id)),null,p_actor) then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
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
  select r.id into released from private.parent_portal_releases r
  where r.verification_id = family.id and r.revoked_at is null
    and ((p_kind = 'attempt' and r.attempt_id = p_source_id)
      or (p_kind = 'metric' and r.metric_id = p_source_id))
  for update;
  if not found then
    raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
  end if;
  if p_comment is null then
    delete from private.parent_portal_shared_comments where release_id = released;
    return null;
  end if;

  if not private.parent_portal_family_ready(family.id) then
    raise exception 'parent_portal_family_unavailable' using errcode = '55000';
  end if;
  if not exists (
    select 1 from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id) p
    where p.release_id = released and p.release_state = 'published'
  ) or not exists (
    select 1 from private.parent_portal_exam_comments c
    where c.student_id = family.student_id and c.comment = p_comment
      and ((p_kind = 'attempt' and c.attempt_id = p_source_id)
        or (p_kind = 'metric' and c.metric_id = p_source_id))
  ) then
    raise exception 'parent_portal_preview_stale' using errcode = '40001';
  end if;
  insert into private.parent_portal_shared_comments (release_id, comment, shared_by)
  values (released, p_comment, p_actor)
  on conflict (release_id) do update
    set comment = excluded.comment, shared_by = excluded.shared_by,
      shared_at = statement_timestamp();
  return p_comment;
end;
$$;
revoke all on function private.staff_parent_portal_share_comment(text,uuid,uuid,uuid,text,uuid,text) from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_share_comment(text,uuid,uuid,uuid,text,uuid,text) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_share_comment(text,uuid,uuid,uuid,text,uuid,text) to service_role;


-- Class counts also depend on the actor's current, non-archived assignment.
create function private.staff_parent_portal_scoped_classes(p_partner text,p_ws_id uuid,p_actor uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with scope as materialized (
    select private.parent_portal_staff_groups(p_ws_id,p_actor,'{}',null) as groups,
      private.staff_parent_portal_classes(p_partner,p_ws_id) as body
  )
  select case when groups is null then body else jsonb_build_object('unclassed',0,
    'classes',coalesce((select jsonb_agg(c order by ord)
      from jsonb_array_elements(body -> 'classes') with ordinality x(c,ord)
      where (c ->> 'id')::uuid = any(groups)),'[]'::jsonb)) end from scope
$$;
revoke all on function private.staff_parent_portal_scoped_classes(text,uuid,uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_scoped_classes(text,uuid,uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_scoped_classes(text,uuid,uuid) to service_role;

notify pgrst, 'reload schema';
commit;
