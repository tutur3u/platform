-- A daily report shows each homework item's mark, and the class page shows a
-- monthly report's own content and comment as the family reads them.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- One class post as one family reads it, in the shape of a report's lesson, or
-- null unless this student's result was approved, however long ago.
-- Homework carries its marks, which everyone who can open the post already sees.
-- A mark without a maximum, or above it, is left out until staff correct it.
create or replace function private.parent_portal_daily(p_post_id uuid, p_contact_id uuid)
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
        'score', case when (k.homework_results #>> array[i.item ->> 'id', 'score'])::numeric
            <= (i.item ->> 'max_score')::numeric then
          trim_scale((k.homework_results #>> array[i.item ->> 'id', 'score'])::numeric)::text end,
        'maxScore', trim_scale((i.item ->> 'max_score')::numeric)::text) order by i.ord)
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

-- One class as staff publish it.
CREATE OR REPLACE FUNCTION private.staff_parent_portal_class(p_partner text, p_ws_id uuid, p_group_id uuid, p_include_invoices boolean, p_include_reports boolean, p_include_scores boolean, p_include_posts boolean DEFAULT false, p_include_attendance boolean DEFAULT false, p_include_daily boolean DEFAULT NULL::boolean, p_group_ids uuid[] DEFAULT NULL::uuid[], p_actor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET "TimeZone" TO 'UTC'
AS $function$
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
        and private.parent_portal_main_link(p_partner, l.id)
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
        and (note.student_id = f.student_id
          or (f.student_id is null and note.contact_id = f.contact_id))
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
$function$;
revoke all on function private.staff_parent_portal_class(text, uuid, uuid, boolean, boolean, boolean, boolean, boolean, boolean, uuid[], uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_class(text,uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,uuid[],uuid) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_class(text, uuid, uuid, boolean, boolean, boolean, boolean, boolean, boolean, uuid[], uuid) to service_role;

commit;
