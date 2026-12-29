-- Staff publish to parents one class at a time, or to every class at once.
-- An approved report can go to the parent app whether or not it was emailed.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- What staff can offer a family: a report counts from its approval.
-- tuturuuu: no-grant (internal)
CREATE OR REPLACE FUNCTION private.parent_portal_preview_source(p_partner text, p_ws_id uuid, p_verification_id uuid)
 RETURNS TABLE(kind text, source_id uuid, title text, grade text, amount text, paid_amount text, currency text, digest text, release_id uuid, release_state text, published_at timestamp with time zone)
 language plpgsql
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
  ), sources as (
    select x.kind, x.id, x.title, x.grade, null::text as amount, null::text as paid,
      null::text as currency, x.revision, x.src_ts,
      case when x.kind = 'report' then null
        else private.parent_portal_learning_sha256(x.title, x.grade) end as sha
    from learning x
    cross join family f
    join public.workspace_user_groups g on g.id = x.group_id and g.ws_id = f.ws_id
    join public.workspace_user_groups_users member
      on member.group_id = g.id and member.user_id = f.contact_id and member.role = 'STUDENT'
    where g.is_course_published and not g.archived and g.is_guest is false
      and nullif(btrim(x.title), '') is not null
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
        else 'invoice' end as rkind,
      coalesce(r.report_id, r.attempt_id, r.metric_id, r.invoice_id) as sid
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
         where r.rkind = 'metric' and um.id = r.sid)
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

revoke all on function private.parent_portal_preview_source(text,uuid,uuid)
  from public,anon,authenticated,service_role;

-- What a parent reads: the published revision, approved before it was published.
CREATE OR REPLACE FUNCTION private.read_partner_parent_portal(p_partner text, p_parent_id uuid, p_child_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET "TimeZone" TO 'UTC'
AS $function$
  with tenant as materialized (
    select p.partner, p.ws_id
    from private.parent_portal_partners p
    join public.workspaces w on w.id = p.ws_id
    where p.partner = p_partner and p.enabled and w.personal is false
      and w.deleted is false
      and not exists (
        select 1 from public.user_suspensions s
        where s.user_id = p_parent_id and s.lifted_at is null
          and (s.expires_at is null or s.expires_at > statement_timestamp())
      )
      and (select count(*) = 1 and bool_and(lower(btrim(cfg.value)) = 'true')
           from public.list_workspace_secret_config(p.ws_id) cfg
           where cfg.name = 'ENABLE_EDUCATION')
  ), children as materialized (
    select v.id, v.ws_id, v.student_id, v.contact_id, v.verified_at,
      jsonb_build_object('id', v.id, 'name',
        coalesce(nullif(btrim(c.display_name), ''), nullif(btrim(c.full_name), ''))) as child
    from tenant t
    join private.parent_portal_verifications v
      on v.partner = t.partner and v.ws_id = t.ws_id
    join public.tulearn_parent_student_links l
      on l.id = v.link_id and l.ws_id = v.ws_id and l.parent_user_id = v.parent_id
      and l.student_workspace_user_id = v.contact_id
      and l.student_platform_user_id = v.student_id and l.accepted_at = v.accepted_at
    join public.workspace_users c on c.id = v.contact_id and c.ws_id = v.ws_id
    join public.workspace_user_linked_users a on a.virtual_user_id = v.contact_id
      and a.platform_user_id = v.student_id and a.ws_id = v.ws_id
    where v.parent_id = p_parent_id and v.revoked_at is null
      and v.verified_at <= statement_timestamp() and a.created_at <= v.accepted_at
      and not exists (
        select 1 from public.workspace_user_linked_users other_binding
        where other_binding.ws_id = v.ws_id and other_binding.virtual_user_id = v.contact_id
          and other_binding.platform_user_id <> v.student_id
      )
      and l.status = 'active' and l.revoked_at is null
      and c.archived is false and (c.archived_until is null or c.archived_until <= statement_timestamp())
      and (p_child_id is null or v.id = p_child_id)
    order by v.id limit 100
  ), released as (
    select r.id, r.published_at, r.report_id, r.report_revision, r.attempt_id,
      r.metric_id, r.invoice_id, r.source_sha256,
      c.contact_id, c.student_id, c.ws_id
    from children c join private.parent_portal_releases r on r.verification_id = c.id
    where c.id = p_child_id and r.revoked_at is null
      and r.published_at between c.verified_at and statement_timestamp()
      and r.published_by not in (p_parent_id, c.student_id)
  ), learning as (
    select r.id, r.published_at, r.ws_id, r.contact_id, m.group_id,
      m.title, m.content as result, trim_scale(m.score::numeric)::text as grade, m.feedback,
      r.source_sha256
    from released r join private.external_user_monthly_reports m
      on m.id = r.report_id and m.user_id = r.contact_id and m.review_revision = r.report_revision
    where m.report_approval_status = 'APPROVED' and m.generation_status = 'ready'
      and m.approved_at <= r.published_at
    union all
    select r.id, r.published_at, r.ws_id, r.contact_id, t.course_id,
      t.name, null, trim_scale(a.score::numeric)::text,
      (select s.comment from private.parent_portal_shared_comments s where s.release_id = r.id), r.source_sha256
    from released r join public.course_test_attempts a
      on a.id = r.attempt_id and a.user_id = r.student_id
    join public.course_tests t on t.id = a.test_id
    where t.is_published and t.is_score_published
      and a.submitted_at <= r.published_at and a.score is not null
    union all
    select r.id, r.published_at, r.ws_id, r.contact_id, m.group_id,
      m.name, null, trim_scale(mark.value::numeric)::text,
      (select s.comment from private.parent_portal_shared_comments s where s.release_id = r.id), r.source_sha256
    from released r join public.user_group_metrics m on m.id = r.metric_id and m.ws_id = r.ws_id
    join public.user_indicators mark on mark.indicator_id = m.id and mark.user_id = r.contact_id
    where mark.value is not null and mark.created_at <= r.published_at
  ), results as (
    select x.id, x.published_at, jsonb_build_object(
      'id', x.id, 'title', x.title, 'result', x.result, 'grade', x.grade,
      'feedback', x.feedback, 'publishedAt', x.published_at
    ) as item
    from learning x join public.workspace_user_groups g
      on g.id = x.group_id and g.ws_id = x.ws_id
    join public.workspace_user_groups_users member
      on member.group_id = g.id and member.user_id = x.contact_id and member.role = 'STUDENT'
    where g.is_course_published and not g.archived and g.is_guest is false
      and nullif(btrim(x.title), '') is not null
      and (x.source_sha256 is null or x.source_sha256 =
        sha256(convert_to(jsonb_build_array(x.title, x.grade)::text, 'UTF8')))
    order by x.published_at desc, x.id limit 50
  ), amounts as (
    select r.id, r.published_at, r.source_sha256,
      trim_scale(i.price::numeric + i.total_diff::numeric)::text as amount,
      trim_scale(i.paid_amount::numeric)::text as paid, upper(w.currency) as currency
    from released r join public.finance_invoices i
      on i.id = r.invoice_id and i.ws_id = r.ws_id and i.customer_id = r.contact_id
    join private.workspace_wallets w on w.id = i.wallet_id and w.ws_id = r.ws_id
    join public.transaction_categories cat on cat.id = i.category_id and cat.ws_id = r.ws_id
    where i.created_at <= r.published_at and w.archived_at is null
      and upper(w.currency) ~ '^[A-Z]{3}$'
  ), invoices as (
    select id, published_at, jsonb_build_object(
      'id', id, 'amount', amount, 'paidAmount', paid, 'currency', currency, 'publishedAt', published_at
    ) as item
    from amounts
    where source_sha256 = sha256(convert_to(jsonb_build_array(amount, paid, currency)::text, 'UTF8'))
    order by published_at desc, id limit 50
  )
  select case
    when p_child_id is null then jsonb_build_object('children',
      coalesce((select jsonb_agg(child order by id) from children), '[]'::jsonb))
    when not exists (select 1 from children) then jsonb_build_object('child', null)
    else jsonb_build_object(
      'child', (select child from children),
      'results', coalesce((select jsonb_agg(item order by published_at desc, id) from results), '[]'::jsonb),
      'invoices', coalesce((select jsonb_agg(item order by published_at desc, id) from invoices), '[]'::jsonb)
    )
  end;
$function$;

revoke all on function private.read_partner_parent_portal(text, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.read_partner_parent_portal(text,uuid,uuid) review=service-role-parent-portal-read
grant execute on function private.read_partner_parent_portal(text, uuid, uuid) to service_role;

-- A mark is homework when its name or one of its categories says so, in
-- Vietnamese with or without accents, or in English.
create function private.parent_portal_is_homework(p_label text)
returns boolean
language sql immutable parallel safe
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(
    regexp_replace(normalize(lower(p_label), nfd), '[\u0300-\u036f]', '', 'g')
      ~ '(^|[^a-z0-9])(btvn|bai tap|homework)([^a-z0-9]|$)', false);
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_is_homework(text)
  from public, anon, authenticated, service_role;

-- The classes staff publish by: current ones a parent could read from, which
-- leaves out archived and guest groups.
create function private.parent_portal_classes(p_ws_id uuid, p_contact_id uuid default null)
returns table (group_id uuid, contact_id uuid)
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select g.id, c.id
  from public.workspace_user_groups g
  join public.workspace_user_groups_users member
    on member.group_id = g.id and member.role = 'STUDENT'
  join public.workspace_users c on c.id = member.user_id and c.ws_id = g.ws_id
  where g.ws_id = p_ws_id and not g.archived and g.is_guest is false
    and c.archived is false
    and (p_contact_id is null or c.id = p_contact_id);
$$;
-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_classes(uuid, uuid)
  from public, anon, authenticated, service_role;

-- `linked` counts the students with a verified parent who can read now.
-- `unclassed` counts the accepted parent links of students in no listed class.
create function private.staff_parent_portal_classes(p_partner text, p_ws_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  return (
    with members as materialized (
      select * from private.parent_portal_classes(p_ws_id)
    ), ready as materialized (
      select distinct v.contact_id from private.parent_portal_verifications v
      where v.partner = p_partner and v.ws_id = p_ws_id and v.revoked_at is null
        and private.parent_portal_family_ready(v.id)
    ), classes as (
      select g.id, g.name, g.is_course_published, count(*) as students,
        count(r.contact_id) as linked
      from members m
      join public.workspace_user_groups g on g.id = m.group_id
      left join ready r on r.contact_id = m.contact_id
      group by g.id
    )
    select jsonb_build_object(
      'classes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name,
        'published', c.is_course_published, 'students', c.students, 'linked', c.linked)
        order by lower(c.name), c.id) from classes c), '[]'::jsonb),
      'unclassed', (select count(*) from public.tulearn_parent_student_links l
        where l.ws_id = p_ws_id and l.status = 'active' and l.revoked_at is null
          and l.accepted_at is not null
          and not exists (select 1 from members m
            where m.contact_id = l.student_workspace_user_id)))
  );
end;
$$;
revoke all on function private.staff_parent_portal_classes(text, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_classes(text,uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_classes(text, uuid) to service_role;

-- One row per student and parent of a class with everything that could be
-- published. Without a class it lists the families of students in no listed
-- class. An item that belongs to none of the student's listed classes, such as
-- an invoice for no class, is listed in each of them. `seen` is true once the
-- parent has read the notification about the published item.
alter table private.parent_portal_releases add column publication_version uuid;
-- Keep legacy RPCs compatible during rollout. Every staff preview binds its
-- digest to both the verification and the observed release, including absence.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_review_digest(p_digest text, p_verified timestamptz, p_version uuid)
returns text language sql stable set search_path=pg_catalog,pg_temp as $$
  select case when p_digest is not null then private.parent_portal_records_digest(
    jsonb_build_array(p_digest, extract(epoch from p_verified), p_version)) end
$$;
revoke all on function private.parent_portal_review_digest(text,timestamptz,uuid)
  from public,anon,authenticated,service_role;

-- Both the old detailed preview and class previews read through this RPC.
-- Expose only the reviewed token. The source hash is for internal storage.
CREATE OR REPLACE FUNCTION private.staff_parent_portal_preview(p_partner text, p_ws_id uuid, p_verification_id uuid)
 RETURNS TABLE(kind text, source_id uuid, title text, grade text, amount text, paid_amount text, currency text, digest text, release_id uuid, release_state text, published_at timestamp with time zone)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select p.kind,p.source_id,p.title,p.grade,p.amount,p.paid_amount,p.currency,
    private.parent_portal_review_digest(p.digest,v.verified_at,coalesce(r.publication_version,r.id)),
    p.release_id,p.release_state,p.published_at
  from private.parent_portal_preview_source(p_partner,p_ws_id,p_verification_id) p
  left join private.parent_portal_verifications v on v.id=p_verification_id
  left join private.parent_portal_releases r on r.id=p.release_id
$$;
revoke all on function private.staff_parent_portal_preview(text, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_preview(text,uuid,uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_preview(text, uuid, uuid) to service_role;

create function private.staff_parent_portal_class(
  p_partner text, p_ws_id uuid, p_group_id uuid,
  p_include_invoices boolean, p_include_reports boolean, p_include_scores boolean,
  p_include_posts boolean default false, p_include_attendance boolean default false
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  zone text;
begin
  if p_include_invoices is null or p_include_reports is null or p_include_scores is null then
    raise exception 'parent_portal_page_invalid' using errcode = '22023';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  if p_group_id is not null and not exists (
    select 1 from public.workspace_user_groups g
    where g.id = p_group_id and g.ws_id = p_ws_id and not g.archived and g.is_guest is false
  ) then
    raise exception 'parent_portal_class_unavailable' using errcode = 'P0002';
  end if;
  select private.parent_portal_time_zone(w.timezone) into zone
  from public.workspaces w where w.id = p_ws_id;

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
          and c.archived is false end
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
      'learningUsed', case when p_include_reports and p_include_scores then used.learning end,
      'invoicesUsed', case when p_include_invoices then used.invoices end,
      'items', coalesce(found.items, '[]'::jsonb),
      'pending', coalesce(waiting.reports, '[]'::jsonb)
    ) order by lower(f.child_name) nulls last, f.contact_id, f.link_id), '[]'::jsonb))
    from families f
    left join lateral (
      select count(*) filter (where r.invoice_id is null) as learning,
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
        'attachment', attachment.content,
        'attachmentDigest', private.parent_portal_records_digest(attachment.content),
        'shared_comment', copies.by_release -> i.release_id::text ->> 'comment',
        'shared_details', copies.by_release -> i.release_id::text ->> 'details',
        'month', to_char(coalesce(
          (select period.period_start::timestamp from private.parent_portal_report_period(report.id) period),
          a.submitted_at at time zone zone, mark.created_at at time zone zone,
          inv.created_at at time zone zone), 'YYYY-MM'),
        'homework', i.kind = 'metric' and (private.parent_portal_is_homework(i.title) or exists (
          select 1 from private.user_group_metric_category_links cl
          join private.user_group_metric_categories cat on cat.id = cl.category_id
          where cl.metric_id = i.source_id and private.parent_portal_is_homework(cat.name))),
        'seen', i.release_state = 'published' and exists (
          select 1 from private.parent_portal_notices n
          where n.verification_id = f.active_id and i.release_id = any(n.release_ids)
            and n.read_at is not null)
      ) order by i.kind, i.title nulls last, i.source_id) as items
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
        else array[coalesce(report.group_id, test.course_id, metric.group_id)] end as groups) owner
      where case i.kind when 'invoice' then p_include_invoices
          when 'report' then p_include_reports else p_include_scores end
        and (p_group_id = any(owner.groups) or not owner.groups && f.groups)
    ) found on true
    left join lateral (
      select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title,
        'month', to_char(period.period_start, 'YYYY-MM'))
        order by period.period_start desc, m.title, m.id) as reports
      from private.external_user_monthly_reports m
      left join lateral private.parent_portal_report_period(m.id) period on true
      where p_include_reports and m.user_id = f.contact_id and m.group_id = p_group_id
        and m.report_approval_status = 'PENDING' and m.generation_status <> 'generating'
        and nullif(btrim(m.title), '') is not null
    ) waiting on true
  );
end;
$$;
revoke all on function private.staff_parent_portal_class(text, uuid, uuid, boolean, boolean, boolean, boolean, boolean)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_class(text,uuid,uuid,boolean,boolean,boolean,boolean,boolean) review=service-role-parent-portal-staff-preview
grant execute on function
  private.staff_parent_portal_class(text, uuid, uuid, boolean, boolean, boolean, boolean, boolean) to service_role;

-- A receipt becomes unusable on any subsequent edit, including a legacy publication.

-- tuturuuu: no-grant (internal)
create function private.parent_portal_stamp_release() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  new.publication_version := gen_random_uuid();
  return new;
end;
$$;
revoke all on function private.parent_portal_stamp_release() from public, anon, authenticated, service_role;
create trigger parent_portal_stamp_release before insert or update on private.parent_portal_releases
  for each row execute function private.parent_portal_stamp_release();

-- All publishers, including the previous website, use the same locked
-- comparison. Preserve the invoice and report snapshot rules from 060204.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_publish_reviewed(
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
revoke all on function private.parent_portal_publish_reviewed(text,uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;

create or replace function private.staff_parent_portal_publish(
  p_partner text,p_ws_id uuid,p_verification_id uuid,p_actor uuid,p_items jsonb
) returns integer language sql security definer set search_path=pg_catalog,pg_temp as $$
  select private.parent_portal_publish_reviewed(p_partner,p_ws_id,p_verification_id,p_actor,p_items)
$$;
revoke all on function private.staff_parent_portal_publish(text,uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_publish(text,uuid,uuid,uuid,jsonb) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_publish(text,uuid,uuid,uuid,jsonb) to service_role;

create function private.staff_parent_portal_publish_with_details(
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
        when 'invoice' then r.invoice_id when 'metric' then r.metric_id when 'attempt' then r.attempt_id end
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

create function private.staff_parent_portal_undo_release(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_release_id uuid, p_actor uuid, p_version uuid
) returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform 1 from private.parent_portal_releases r where r.id = p_release_id
    and r.verification_id = p_verification_id and r.publication_version = p_version
    and r.published_by = p_actor and r.revoked_at is null for update;
  if not found then
    raise exception 'parent_portal_preview_stale' using errcode = 'PT409';
  end if;
  perform private.staff_parent_portal_revoke_release(p_partner,p_ws_id,p_verification_id,p_release_id,p_actor);
end;
$$;
revoke all on function private.staff_parent_portal_undo_release(text,uuid,uuid,uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_undo_release(text,uuid,uuid,uuid,uuid,uuid) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_undo_release(text,uuid,uuid,uuid,uuid,uuid) to service_role;

create function private.staff_parent_portal_preview_checked(
  p_partner text, p_ws_id uuid, p_verification_id uuid,
  p_include_invoices boolean, p_include_reports boolean, p_include_scores boolean,
  p_kind text default null,
  p_limit integer default 100, p_offset integer default 0
) returns table (
  kind text, source_id uuid, title text, grade text, amount text,
  paid_amount text, currency text, digest text, release_id uuid,
  release_state text, published_at timestamptz, result text,
  feedback text, invoice_created_at timestamptz, total_items bigint,
  learning_used bigint, invoices_used bigint
)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select * from private.staff_parent_portal_preview_details(p_partner,p_ws_id,p_verification_id,
    p_include_invoices,p_include_reports,p_include_scores,p_kind,p_limit,p_offset)
$$;
revoke all on function private.staff_parent_portal_preview_checked(text,uuid,uuid,boolean,boolean,boolean,text,integer,integer)
  from public,anon,authenticated,service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_preview_checked(text,uuid,uuid,boolean,boolean,boolean,text,integer,integer) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_preview_checked(text,uuid,uuid,boolean,boolean,boolean,text,integer,integer) to service_role;

create function private.staff_parent_portal_publish_checked(
  p_partner text,p_ws_id uuid,p_verification_id uuid,p_actor uuid,p_items jsonb
) returns integer language sql security definer set search_path=pg_catalog,pg_temp as $$
  select private.parent_portal_publish_reviewed(p_partner,p_ws_id,p_verification_id,p_actor,p_items)
$$;
revoke all on function private.staff_parent_portal_publish_checked(text,uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_publish_checked(text,uuid,uuid,uuid,jsonb) review=service-role-parent-portal-staff-write
grant execute on function private.staff_parent_portal_publish_checked(text,uuid,uuid,uuid,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
