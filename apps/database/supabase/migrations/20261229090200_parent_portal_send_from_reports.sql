-- Staff share reports by class, or straight from the page that emails them.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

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
        'postIds', array(select p.id from posts p where p.day = l.day
          and p.session_id is not distinct from l.session_id order by p.id),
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

revoke all on function private.parent_portal_build_report_records(uuid, uuid)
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
        select 1 from jsonb_array_elements_text(l.lesson -> 'postIds') src(id)
        where not exists (
          select 1 from private.user_group_posts p
          where p.id = src.id::uuid and p.post_approval_status = 'APPROVED'
        ) or exists (
          select 1 from private.parent_portal_releases r
          where r.verification_id = p_verification_id and r.post_id = src.id::uuid
            and r.revoked_at is not null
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
  p_include_daily boolean default null, p_group_ids uuid[] default null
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
        'feedback', note.comment,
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
      ) - (case when p_include_daily is null then array['day','older'] else array[]::text[] end)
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
        and (p_group_id = any(owner.groups) or not owner.groups && f.groups)
        and (p_group_ids is null or owner.groups && p_group_ids)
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

revoke all on function private.staff_parent_portal_class(text, uuid, uuid, boolean, boolean, boolean, boolean, boolean, boolean, uuid[])
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_class(text,uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,uuid[]) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_class(text, uuid, uuid, boolean, boolean, boolean, boolean, boolean, boolean, uuid[]) to service_role;

-- The class records of one report. The family's other reports beside it are
-- limited to the classes in `p_group_ids`.
drop function private.staff_parent_portal_report_records(text, uuid, uuid, uuid, boolean, boolean, boolean);
create function private.staff_parent_portal_report_records(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_report_id uuid,
  p_include_scores boolean, p_include_posts boolean, p_include_attendance boolean,
  p_group_ids uuid[] default null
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
        where v.id = p_verification_id and (p_group_ids is null or exists (
          select 1 from private.parent_portal_releases r
          join private.external_user_monthly_reports own on own.id = r.report_id
          where r.id = (x.report ->> 'id')::uuid and own.group_id = any(p_group_ids)))), '[]'::jsonb))
    from private.external_user_monthly_reports m
    join public.workspace_user_groups g on g.id = m.group_id
    cross join lateral private.parent_portal_report_period(m.id) p
    where m.id = p_report_id);
end;
$$;
revoke all on function private.staff_parent_portal_report_records(text, uuid, uuid, uuid, boolean, boolean, boolean, uuid[])
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_report_records(text,uuid,uuid,uuid,boolean,boolean,boolean,uuid[]) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_report_records(text, uuid, uuid, uuid, boolean, boolean, boolean, uuid[]) to service_role;

-- One daily report as staff preview it for a family.
create function private.staff_parent_portal_daily(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_post_id uuid
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  lesson jsonb;
begin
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
revoke all on function private.staff_parent_portal_daily(text, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_daily(text,uuid,uuid,uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_daily(text, uuid, uuid, uuid) to service_role;

-- Whether every item, or every release, belongs to a class in `p_group_ids`,
-- for staff who may only share within their own classes.
create function private.staff_parent_portal_within(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_items jsonb, p_group_ids uuid[]
) returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(bool_and(coalesce(
    (p_group_ids is null or owner.groups && p_group_ids)
    and (not (it.value ? 'releaseId') or (r.id is not null
      and (it.value -> 'allowedKinds') ? item.kind)), false)), false)
  from private.parent_portal_verifications v
  cross join lateral jsonb_array_elements(p_items) it(value)
  left join private.parent_portal_releases r
    on r.id = (it.value ->> 'releaseId')::uuid and r.verification_id = v.id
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
      join private.user_group_post_checks k on k.post_id = p.id and k.user_id = v.contact_id
      where p.id = item.id)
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
revoke all on function private.staff_parent_portal_within(text, uuid, uuid, jsonb, uuid[])
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_within(text,uuid,uuid,jsonb,uuid[]) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_within(text, uuid, uuid, jsonb, uuid[]) to service_role;

-- Where the reports of one page stand with the parents: `reason` says why one
-- cannot be sent, and `families` lists each verified parent with what they
-- have. Items outside the workspace or `p_group_ids` are left out. Marks are
-- shared one by one in the parent portal, so the class records that go with a
-- monthly report leave them out. The digest of an item covers its text, those
-- records and what each family has now, so any change since then stops a send.
create function private.staff_parent_portal_targets(
  p_partner text, p_ws_id uuid, p_items jsonb, p_group_ids uuid[] default null,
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
  return (
    with wanted as (
      select distinct it.value ->> 'kind' as kind, (it.value ->> 'id')::uuid as id,
        (it.value ->> 'contactId')::uuid as contact_id
      from jsonb_array_elements(p_items) it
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
revoke all on function private.staff_parent_portal_targets(text, uuid, jsonb, uuid[], boolean, boolean)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_targets(text,uuid,jsonb,uuid[],boolean,boolean) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_targets(text, uuid, jsonb, uuid[], boolean, boolean) to service_role;

notify pgrst, 'reload schema';
commit;
