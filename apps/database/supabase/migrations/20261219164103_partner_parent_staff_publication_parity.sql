set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Forward fixes for the EASY staff publication flow (product review F-1211,
-- M1-M5). Earlier migrations stay untouched; this one replaces the staff
-- functions so that what staff see matches what a guardian can read:
--   M1  every staff read/write path refuses a partner the guardian read would
--       refuse (disabled, personal or deleted workspace, ENABLE_EDUCATION off).
--       Withdrawals stay available so consent can always be taken back.
--   M2  the family list counts only releases a guardian can read right now and
--       reports the rest as hidden.
--   M3  family and item lists are paged with a total; the item evaluator no
--       longer truncates at 400 alphabetical rows; a family cannot hold more
--       releases than the guardian read returns (50 per list).
--   M4  verification and family listing use the guardian read's child
--       eligibility, and active releases whose source or family is no longer
--       eligible stay listed (state 'unavailable') so staff can withdraw them.
--   M5  staff lists drop each kind the caller may not see (reports, test
--       attempts and metrics, invoices) before counting, so totals, release
--       counts and guardian slot usage never include them. The three flags
--       have no defaults, so every caller must say which kinds it may see;
--       the web route passes them from the caller's workspace permissions.
-- Nothing here enables a partner or discloses anything new to a guardian.

-- 'missing' has no partner row, 'ready' mirrors the guardian read's tenant
-- gate (enabled partner, team workspace, exactly one ENABLE_EDUCATION row set
-- to true), anything else is 'disabled'.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_partner_state(p_partner text, p_ws_id uuid)
returns text
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select case
    when not exists (
      select 1 from private.parent_portal_partners p
      where p.partner = p_partner and p.ws_id = p_ws_id
    ) then 'missing'
    when exists (
      select 1
      from private.parent_portal_partners p
      join public.workspaces w on w.id = p.ws_id
      where p.partner = p_partner and p.ws_id = p_ws_id and p.enabled
        and w.personal is false and w.deleted is false
    )
    and (select count(*) from public.workspace_secrets s
         where s.ws_id = p_ws_id and s.name = 'ENABLE_EDUCATION') = 1
    and lower(btrim(coalesce(
      private.workspace_secret_config_value(p_ws_id, 'ENABLE_EDUCATION'), ''))) = 'true'
    then 'ready'
    else 'disabled'
  end;
$$;

-- The guardian read's child eligibility for one accepted link: a live link,
-- the pinned account binding, one platform account per contact, a contact
-- that is not (temporarily) archived, and an unsuspended guardian.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_link_ready(p_ws_id uuid, p_link_id uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1
    from public.tulearn_parent_student_links l
    join public.workspace_users c
      on c.id = l.student_workspace_user_id and c.ws_id = l.ws_id
    join public.workspace_user_linked_users a
      on a.virtual_user_id = l.student_workspace_user_id
      and a.platform_user_id = l.student_platform_user_id and a.ws_id = l.ws_id
    where l.id = p_link_id and l.ws_id = p_ws_id
      and l.status = 'active' and l.revoked_at is null and l.accepted_at is not null
      and a.created_at <= l.accepted_at
      and not exists (
        select 1 from public.workspace_user_linked_users other_binding
        where other_binding.ws_id = l.ws_id
          and other_binding.virtual_user_id = l.student_workspace_user_id
          and other_binding.platform_user_id <> l.student_platform_user_id
      )
      and c.archived is false
      and (c.archived_until is null or c.archived_until <= statement_timestamp())
      and not exists (
        select 1 from public.user_suspensions s
        where s.user_id = l.parent_user_id and s.lifted_at is null
          and (s.expires_at is null or s.expires_at > statement_timestamp())
      )
  );
$$;

-- Whether the guardian read would list this verified family as a child.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_family_ready(p_verification_id uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1
    from private.parent_portal_verifications v
    join public.tulearn_parent_student_links l
      on l.id = v.link_id and l.ws_id = v.ws_id and l.parent_user_id = v.parent_id
      and l.student_workspace_user_id = v.contact_id
      and l.student_platform_user_id = v.student_id and l.accepted_at = v.accepted_at
    where v.id = p_verification_id and v.revoked_at is null
      and v.verified_at <= statement_timestamp()
      and private.parent_portal_link_ready(v.ws_id, l.id)
  );
$$;

drop function private.staff_parent_portal_families(text, uuid);

-- One page of the verified links of a workspace. Releases are counted as the
-- guardian would see them: active_releases are readable now, hidden_releases
-- are still on record but hidden until staff re-publish or withdraw them.
create function private.staff_parent_portal_families(
  p_partner text, p_ws_id uuid,
  p_include_invoices boolean, p_include_reports boolean, p_include_scores boolean,
  p_search text default null,
  p_limit integer default 50, p_offset integer default 0
) returns table (
  link_id uuid, contact_id uuid, child_name text, parent_name text,
  accepted_at timestamptz, verification_id uuid, verified_at timestamptz,
  revoked_at timestamptz, active_releases bigint, hidden_releases bigint,
  eligible boolean, total_families bigint
)
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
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
      where (p_include_invoices or i.kind <> 'invoice')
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
$$;

-- Record staff verification of one accepted guardian link. Re-verifying a
-- revoked family restores consent only; earlier releases stay revoked.
create or replace function private.staff_parent_portal_verify(
  p_partner text, p_ws_id uuid, p_link_id uuid, p_actor uuid
) returns uuid
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  link public.tulearn_parent_student_links%rowtype;
  result uuid;
begin
  if not exists (select 1 from private.parent_portal_partners
                 where partner = p_partner and ws_id = p_ws_id) then
    raise exception 'parent_portal_partner_missing' using errcode = 'P0002';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  select * into link from public.tulearn_parent_student_links
  where id = p_link_id and ws_id = p_ws_id for share;
  if not found or link.status <> 'active' or link.revoked_at is not null
     or link.accepted_at is null then
    raise exception 'parent_portal_link_unavailable' using errcode = 'P0002';
  end if;
  if p_actor is null or p_actor in (link.parent_user_id, link.student_platform_user_id) then
    raise exception 'parent_portal_self_verification' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.workspace_user_linked_users a
    where a.ws_id = p_ws_id and a.virtual_user_id = link.student_workspace_user_id
      and a.platform_user_id = link.student_platform_user_id
      and a.created_at <= link.accepted_at
  ) then
    raise exception 'parent_portal_binding_unavailable' using errcode = 'P0002';
  end if;
  -- A guardian could not read a child that fails this, so consent must not be
  -- recorded for it: another account bound to the contact, the contact is
  -- archived (now or until a future date), or the guardian is suspended.
  if not private.parent_portal_link_ready(p_ws_id, link.id) then
    raise exception 'parent_portal_family_unavailable' using errcode = '55000';
  end if;

  insert into private.parent_portal_verifications as v (
    partner, ws_id, link_id, parent_id, student_id, contact_id,
    accepted_at, verified_at, verified_by
  ) values (
    p_partner, p_ws_id, link.id, link.parent_user_id, link.student_platform_user_id,
    link.student_workspace_user_id, link.accepted_at, statement_timestamp(), p_actor
  )
  on conflict (link_id, partner, accepted_at) do update
    set verified_at = excluded.verified_at, verified_by = excluded.verified_by,
      revoked_at = null
    where v.revoked_at is not null
  returning v.id into result;

  if result is null then
    raise exception 'parent_portal_already_verified' using errcode = '23505';
  end if;
  return result;
end;
$$;

-- Everything staff could publish for one verified family, plus every active
-- release the guardian cannot read now. The digest is what staff must echo
-- back to publish. A release is 'published' only while the guardian read
-- returns it: same digest, source not newer than the release, family eligible.
-- Otherwise it is 'changed' (the source moved on; re-publish or withdraw) or
-- 'unavailable' (source or family no longer eligible; withdraw only).
-- Unpaged on purpose: callers page, and publish looks items up by id.
create or replace function private.staff_parent_portal_preview(
  p_partner text, p_ws_id uuid, p_verification_id uuid
) returns table (
  kind text, source_id uuid, title text, grade text, amount text,
  paid_amount text, currency text, digest text, release_id uuid,
  release_state text, published_at timestamptz
)
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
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
      m.delivered_at as src_ts
    from family f join private.external_user_monthly_reports m on m.user_id = f.contact_id
    where m.report_approval_status = 'APPROVED' and m.generation_status = 'ready'
      and m.delivery_status = 'sent' and m.delivered_at is not null
      and m.approved_at <= m.delivered_at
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
$$;

-- One page of the preview with the display fields staff need and the totals
-- the UI needs to page and to respect the guardian read's per-list cap.
-- total_items counts the filtered list; learning_used / invoices_used count
-- every active release of the family (readable or hidden), the same rows the
-- publish cap counts. learning_used is null unless the caller may see both
-- reports and scores, and invoices_used unless they may see invoices. Report bodies are returned only for items that can
-- still be shared.
create function private.staff_parent_portal_preview_details(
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
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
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
    where (p_include_invoices or p.kind <> 'invoice')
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
    select count(*) filter (where r.invoice_id is null) as learning,
      count(*) filter (where r.invoice_id is not null) as invoices
    from private.parent_portal_releases r
    join private.parent_portal_verifications v on v.id = r.verification_id
    where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
      and v.revoked_at is null and r.revoked_at is null
  ), rows_out as (
    select pr.kind, pr.source_id, pr.title, pr.grade, pr.amount, pr.paid_amount,
      pr.currency, pr.digest, pr.release_id, pr.release_state, pr.published_at,
      m.content::text as result, m.feedback::text as feedback,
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
$$;

-- Publish or deliberately re-publish exactly the previewed items for one
-- family. Every item must still match the digest staff saw, or nothing is
-- written. A family never holds more active releases than the guardian read
-- returns per list (50 results, 50 invoices), so nothing shown as shared is
-- silently cut off. Items are looked up in one snapshot of the full preview.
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
    select it.ord, it.value ->> 'digest' as want, c.kind, c.source_id, c.digest,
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
          published_by = excluded.published_by, revoked_at = null;
      if not found then
        raise exception 'parent_portal_preview_stale' using errcode = '40001';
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
  private.parent_portal_partner_state(text, uuid),
  private.parent_portal_link_ready(uuid, uuid),
  private.parent_portal_family_ready(uuid),
  private.staff_parent_portal_verify(text, uuid, uuid, uuid),
  private.staff_parent_portal_preview(text, uuid, uuid),
  private.staff_parent_portal_publish(text, uuid, uuid, uuid, jsonb),
  private.staff_parent_portal_families(text, uuid, boolean, boolean, boolean, text, integer, integer),
  private.staff_parent_portal_preview_details(text, uuid, uuid, boolean, boolean, boolean, text, integer, integer)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_families(text,uuid,boolean,boolean,boolean,text,integer,integer) review=service-role-parent-portal-staff-write
grant execute on function
  private.staff_parent_portal_families(text, uuid, boolean, boolean, boolean, text, integer, integer)
  to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_preview_details(text,uuid,uuid,boolean,boolean,boolean,text,integer,integer) review=service-role-parent-portal-staff-preview
grant execute on function
  private.staff_parent_portal_preview_details(text, uuid, uuid, boolean, boolean, boolean, text, integer, integer)
  to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_verify(text,uuid,uuid,uuid) review=service-role-parent-portal-staff-write
grant execute on function
  private.staff_parent_portal_verify(text, uuid, uuid, uuid)
  to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_preview(text,uuid,uuid) review=service-role-parent-portal-staff-preview
grant execute on function
  private.staff_parent_portal_preview(text, uuid, uuid)
  to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_publish(text,uuid,uuid,uuid,jsonb) review=service-role-parent-portal-staff-write
grant execute on function
  private.staff_parent_portal_publish(text, uuid, uuid, uuid, jsonb)
  to service_role;
