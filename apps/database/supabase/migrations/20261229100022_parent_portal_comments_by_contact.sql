-- Comments on marks follow the student's contact, so staff can also share them
-- with parents of a student who has no account.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

create or replace view private.parent_portal_exam_comments
with (security_invoker = true) as
  select note.ws_id, note.student_id, note.attempt_id, null::uuid as metric_id, note.comment,
    null::uuid as contact_id
  from private.parent_portal_attempt_comments note
  where note.attempt_id is not null
  union all
  select metric.ws_id, link.platform_user_id, null::uuid, metric.id, mark.feedback, mark.user_id
  from private.teach_mark_feedback mark
  join public.user_group_metrics metric on metric.id = mark.indicator_id
  left join private.parent_portal_metric_bindings link
    on link.virtual_user_id = mark.user_id and link.ws_id = metric.ws_id
  where mark.feedback is not null;
revoke all on table private.parent_portal_exam_comments
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
CREATE OR REPLACE FUNCTION private.parent_portal_visible_records(p_records jsonb, p_verification_id uuid, p_for_staff boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
                 on v.id = p_verification_id and (v.student_id = c.student_id
                   or (v.student_id is null and v.contact_id = c.contact_id))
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
$function$;
revoke all on function private.parent_portal_visible_records(jsonb, uuid, boolean)
  from public, anon, authenticated, service_role;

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

CREATE OR REPLACE FUNCTION private.staff_parent_portal_preview_details(p_partner text, p_ws_id uuid, p_verification_id uuid, p_include_invoices boolean, p_include_reports boolean, p_include_scores boolean, p_kind text DEFAULT NULL::text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS TABLE(kind text, source_id uuid, title text, grade text, amount text, paid_amount text, currency text, digest text, release_id uuid, release_state text, published_at timestamp with time zone, result text, feedback text, invoice_created_at timestamp with time zone, total_items bigint, learning_used bigint, invoices_used bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
declare
  tenant text := private.parent_portal_partner_state(p_partner, p_ws_id);
begin
  if (p_kind is not null and p_kind not in ('report', 'attempt', 'metric', 'invoice'))
     or p_include_invoices is null or p_include_reports is null
     or p_include_scores is null
     or p_limit is null or p_limit not between 1 and 200
     or p_offset is null or p_offset < 0 then
    raise exception 'parent_portal_page_invalid' using errcode = '22023';
  end if;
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
  with items as (
    select p.* from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id) p
    -- Daily reports are shared by class, which has its own list of them.
    where p.kind <> 'daily' and (p_include_invoices or p.kind <> 'invoice')
      and (p_include_reports or p.kind <> 'report')
      and (p_include_scores or p.kind not in ('attempt', 'metric'))
  ), matched as materialized (
    select i.* from items i where p_kind is null or i.kind = p_kind
  ), counted as (
    select count(*) as n from matched
  ), paged as materialized (
    select x.* from matched x order by x.kind, x.title nulls last, x.source_id
    limit p_limit offset p_offset
  ), used as (
    select count(*) filter (where r.invoice_id is null and r.post_id is null) as learning,
      count(*) filter (where r.invoice_id is not null) as invoices
    from private.parent_portal_releases r
    join private.parent_portal_verifications v on v.id = r.verification_id
    where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
      and v.revoked_at is null and r.revoked_at is null
  ), rows_out as (
    select pr.kind, pr.source_id, pr.title, pr.grade, pr.amount, pr.paid_amount,
      pr.currency, pr.digest, pr.release_id, pr.release_state, pr.published_at,
      m.content::text as result, coalesce(m.feedback::text, note.comment) as feedback,
      inv.created_at as invoice_created_at,
      (select cn.n from counted cn)::bigint as total_items,
      case when p_include_reports and p_include_scores
        then u.learning::bigint else null end as learning_used,
      case when p_include_invoices then u.invoices::bigint else null end as invoices_used
    from paged pr
    cross join used u
    left join private.parent_portal_verifications f
      on f.id = p_verification_id and f.ws_id = p_ws_id and f.partner = p_partner
      and f.revoked_at is null
    left join private.external_user_monthly_reports m
      on pr.kind = 'report' and pr.release_state <> 'unavailable'
      and m.id = pr.source_id and m.user_id = f.contact_id
    left join public.finance_invoices inv
      on pr.kind = 'invoice' and pr.release_state <> 'unavailable'
      and inv.id = pr.source_id and inv.ws_id = f.ws_id and inv.customer_id = f.contact_id
    left join private.parent_portal_exam_comments note
      on pr.kind in ('attempt', 'metric') and pr.release_state <> 'unavailable'
      and (note.student_id = f.student_id
        or (f.student_id is null and note.contact_id = f.contact_id))
      and pr.source_id = coalesce(note.attempt_id, note.metric_id)
  )
  select r.kind, r.source_id, r.title, r.grade, r.amount, r.paid_amount,
    r.currency, r.digest, r.release_id, r.release_state, r.published_at,
    r.result, r.feedback, r.invoice_created_at, r.total_items,
    r.learning_used, r.invoices_used
  from rows_out r
  union all
  -- Preserve total_items and guardian slot usage when a filter or offset is empty.
  select null::text, null::uuid, null::text, null::text, null::text, null::text,
    null::text, null::text, null::uuid, null::text, null::timestamptz,
    null::text, null::text, null::timestamptz,
    cn.n::bigint,
    case when p_include_reports and p_include_scores
      then u.learning::bigint else null end,
    case when p_include_invoices then u.invoices::bigint else null end
  from counted cn
  cross join used u
  where not exists (select 1 from paged)
  order by 1 nulls last, 3 nulls last, 2 nulls last;
end;
$function$;
revoke all on function private.staff_parent_portal_preview_details(text, uuid, uuid, boolean, boolean, boolean, text, integer, integer)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_preview_details(text,uuid,uuid,boolean,boolean,boolean,text,integer,integer) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_preview_details(text, uuid, uuid, boolean, boolean, boolean, text, integer, integer) to service_role;

CREATE OR REPLACE FUNCTION private.staff_parent_portal_share_comment(p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid, p_kind text, p_source_id uuid, p_comment text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  if p_actor is null or p_actor in (family.parent_id, family.student_id)
     or private.parent_portal_own_family(p_ws_id, family.contact_id, p_actor) then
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
    where (c.student_id = family.student_id
        or (family.student_id is null and c.contact_id = family.contact_id))
      and c.comment = p_comment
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
$function$;
revoke all on function private.staff_parent_portal_share_comment(text, uuid, uuid, uuid, text, uuid, text)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_share_comment(text,uuid,uuid,uuid,text,uuid,text) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_share_comment(text, uuid, uuid, uuid, text, uuid, text) to service_role;

-- Check current student accounts as well as the account recorded at verification.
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
  if p_actor is null or p_actor in (family.parent_id, family.student_id)
     or private.parent_portal_own_family(p_ws_id, family.contact_id, p_actor) then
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
  if p_actor is null or p_actor in (family.parent_id, family.student_id)
     or private.parent_portal_own_family(p_ws_id, family.contact_id, p_actor) then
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

commit;
