-- Parents read their daily reports and are told about new ones.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- The newest daily reports one parent can read for one child, in full. One
-- that no longer matches what staff shared stays hidden until they share it
-- again, as every other shared item does.
create function private.read_partner_parent_daily(p_partner text, p_parent_id uuid, p_child_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
  with child as materialized (
    select private.read_partner_parent_portal(p_partner, p_parent_id, p_child_id) -> 'child' as body
  ), recent as materialized (
    select r.id, r.published_at, r.source_sha256, p.id as post_id, p.created_at, v.contact_id, g.name
    from child c
    join private.parent_portal_verifications v on v.id = p_child_id
    join private.parent_portal_releases r on r.verification_id = v.id
    join private.user_group_posts p on p.id = r.post_id
    join public.workspace_user_groups g on g.id = p.group_id and g.ws_id = v.ws_id
    join public.workspace_user_groups_users member
      on member.group_id = g.id and member.user_id = v.contact_id and member.role = 'STUDENT'
    where p_child_id is not null and jsonb_typeof(c.body) = 'object' and r.revoked_at is null
      and r.published_at between v.verified_at and statement_timestamp()
      and r.published_by not in (v.parent_id, v.student_id)
      and g.is_course_published and not g.archived and g.is_guest is false
    order by p.created_at desc, r.id limit 120
  ), shown as (
    select x.*, d.lesson from recent x
    cross join lateral (select private.parent_portal_daily(x.post_id, x.contact_id) as lesson) d
    where d.lesson is not null
      and x.source_sha256 = decode(private.parent_portal_records_digest(d.lesson), 'hex')
    order by x.created_at desc, x.id limit 60
  )
  select case when jsonb_typeof(c.body) is distinct from 'object' then jsonb_build_object('child', null)
    else jsonb_build_object('child', c.body, 'daily', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'className', s.name,
        'publishedAt', s.published_at, 'lesson', s.lesson) order by s.created_at desc, s.id)
      from shown s), '[]'::jsonb)) end
  from child c;
$$;
revoke all on function private.read_partner_parent_daily(text, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.read_partner_parent_daily(text,uuid,uuid) review=service-role-parent-portal-read
grant execute on function private.read_partner_parent_daily(text, uuid, uuid) to service_role;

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
    where c.id in (select r.verification_id from recent r where r.kind = 'daily')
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

-- tuturuuu: no-grant (internal)
revoke all on function private.parent_portal_visible_notices(text, uuid)
  from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.staff_parent_portal_families(p_partner text, p_ws_id uuid, p_include_invoices boolean, p_include_reports boolean, p_include_scores boolean, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(link_id uuid, contact_id uuid, child_name text, parent_name text, accepted_at timestamp with time zone, verification_id uuid, verified_at timestamp with time zone, revoked_at timestamp with time zone, active_releases bigint, hidden_releases bigint, eligible boolean, total_families bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
declare
  tenant text := private.parent_portal_partner_state(p_partner, p_ws_id);
  needle text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if p_include_invoices is null or p_include_reports is null
     or p_include_scores is null
     or p_limit is null or p_limit not between 1 and 100
     or p_offset is null or p_offset < 0 then
    raise exception 'parent_portal_page_invalid' using errcode = '22023';
  end if;
  if tenant = 'disabled' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  elsif tenant = 'missing' then
    return;
  end if;

  return query
  with listed as (
    select l.id as lid, l.student_workspace_user_id as cid, l.accepted_at as acc,
      coalesce(nullif(btrim(c.display_name), ''), nullif(btrim(c.full_name), '')) as cname,
      nullif(btrim(u.display_name), '') as pname,
      v.id as vid, v.verified_at as vat, v.revoked_at as rat
    from private.parent_portal_partners p
    join public.tulearn_parent_student_links l on l.ws_id = p.ws_id
    join public.workspace_users c on c.id = l.student_workspace_user_id and c.ws_id = l.ws_id
    left join public.users u on u.id = l.parent_user_id
    left join private.parent_portal_verifications v
      on v.link_id = l.id and v.partner = p.partner and v.ws_id = p.ws_id
      and v.accepted_at = l.accepted_at
    where p.partner = p_partner and p.ws_id = p_ws_id
      and l.status = 'active' and l.revoked_at is null and l.accepted_at is not null
  ), matched as materialized (
    select x.* from listed x
    where needle is null
      or position(lower(needle) in lower(coalesce(x.cname, ''))) > 0
      or position(lower(needle) in lower(coalesce(x.pname, ''))) > 0
  ), counted as (
    select count(*) as n from matched
  ), paged as materialized (
    select x.* from matched x order by x.cname nulls last, x.lid
    limit p_limit offset p_offset
  ), rows_out as (
    select pr.lid as link_id, pr.cid as contact_id, pr.cname as child_name,
      pr.pname as parent_name, pr.acc as accepted_at, pr.vid as verification_id,
      pr.vat as verified_at, pr.rat as revoked_at,
      coalesce(rc.visible, 0)::bigint as active_releases,
      coalesce(rc.hidden, 0)::bigint as hidden_releases,
      private.parent_portal_link_ready(p_ws_id, pr.lid) as eligible,
      (select cn.n from counted cn)::bigint as total_families
    from paged pr
    left join lateral (
      select count(*) filter (where i.release_state = 'published') as visible,
        count(*) filter (where i.release_state in ('changed', 'unavailable')) as hidden
      from (select pr.vid where pr.vid is not null and pr.rat is null) active_v
      cross join lateral private.staff_parent_portal_preview(p_partner, p_ws_id, active_v.vid) i
      where i.kind <> 'daily' and (p_include_invoices or i.kind <> 'invoice')
        and (p_include_reports or i.kind <> 'report')
        and (p_include_scores or i.kind not in ('attempt', 'metric'))
    ) rc on true
  )
  select r.link_id, r.contact_id, r.child_name, r.parent_name, r.accepted_at,
    r.verification_id, r.verified_at, r.revoked_at, r.active_releases,
    r.hidden_releases, r.eligible, r.total_families
  from rows_out r
  union all
  -- Preserve the true total when an out-of-range offset returns no family rows.
  select null::uuid, null::uuid, null::text, null::text, null::timestamptz,
    null::uuid, null::timestamptz, null::timestamptz,
    null::bigint, null::bigint, null::boolean, cn.n::bigint
  from counted cn
  where cn.n > 0 and not exists (select 1 from paged)
  order by 3 nulls last, 1 nulls last;
end;
$function$;

revoke all on function private.staff_parent_portal_families(text, uuid, boolean, boolean, boolean, text, integer, integer)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_families(text,uuid,boolean,boolean,boolean,text,integer,integer) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_families(text, uuid, boolean, boolean, boolean, text, integer, integer) to service_role;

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
      and note.student_id = f.student_id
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
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_preview_details(text,uuid,uuid,boolean,boolean,boolean,text,integer,integer) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_preview_details(text, uuid, uuid, boolean, boolean, boolean, text, integer, integer) to service_role;

notify pgrst, 'reload schema';
commit;
