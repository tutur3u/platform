-- A parent with both a Learn link and a portal link to one student is one parent
-- to staff: listed once, and stopped as a whole.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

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
      and private.parent_portal_main_link(p_partner, l.id)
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
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_families(text,uuid,boolean,boolean,boolean,text,integer,integer) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_families(text, uuid, boolean, boolean, boolean, text, integer, integer) to service_role;

-- Everyone a message could go to: one row per parent and child.
create or replace function private.staff_parent_portal_message_people(
  p_partner text, p_ws_id uuid, p_announcement_id uuid default null
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  if p_announcement_id is not null and not exists (
    select 1 from private.parent_portal_announcements a
    where a.id = p_announcement_id and a.ws_id = p_ws_id and a.partner = p_partner
  ) then
    raise exception 'parent_portal_message_missing' using errcode = 'P0002';
  end if;
  return (
    with members as materialized (
      select * from private.parent_portal_classes(p_ws_id)
    ), people as (
      select l.id, l.parent_user_id as parent_id, nullif(btrim(u.display_name), '') as parent_name,
        coalesce(nullif(btrim(c.display_name), ''), nullif(btrim(c.full_name), '')) as child_name,
        array(select m.group_id from members m where m.contact_id = c.id order by m.group_id) as groups,
        v.id is not null and private.parent_portal_family_ready(v.id) as ready
      from public.tulearn_parent_student_links l
      join public.workspace_users c on c.id = l.student_workspace_user_id and c.ws_id = l.ws_id
      join public.users u on u.id = l.parent_user_id
      left join private.parent_portal_verifications v on v.link_id = l.id
        and v.partner = p_partner and v.ws_id = p_ws_id and v.accepted_at = l.accepted_at
        and v.revoked_at is null
      where l.ws_id = p_ws_id and l.status = 'active' and l.revoked_at is null
        and l.accepted_at is not null and c.archived is false
        and private.parent_portal_main_link(p_partner, l.id)
    )
    select jsonb_build_object(
      'classes', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name)
          order by lower(g.name), g.id)
        from public.workspace_user_groups g
        where g.id in (select m.group_id from members m)), '[]'::jsonb),
      'people', coalesce((select jsonb_agg(jsonb_build_object('parentId', p.parent_id,
          'parentName', p.parent_name, 'childName', p.child_name,
          'classIds', to_jsonb(p.groups), 'ready', p.ready)
          order by lower(p.parent_name) nulls last, lower(p.child_name) nulls last, p.id)
        from people p), '[]'::jsonb),
      'received', coalesce((select jsonb_agg(jsonb_build_object('parentId', n.parent_id,
          'read', n.read_at is not null) order by n.parent_id)
        from private.parent_portal_notices n
        where n.announcement_id = p_announcement_id), '[]'::jsonb))
  );
end;
$$;
revoke all on function private.staff_parent_portal_message_people(text, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_message_people(text,uuid,uuid) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_message_people(text, uuid, uuid) to service_role;

-- Stops sharing a student with the parent of this verification, through every link.
create or replace function private.staff_parent_portal_revoke_family(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid
) returns void
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  family private.parent_portal_verifications%rowtype;
begin
  if p_actor is null then
    raise exception 'parent_portal_actor_required' using errcode = '42501';
  end if;
  update private.parent_portal_verifications
  set revoked_at = statement_timestamp()
  where id = p_verification_id and partner = p_partner and ws_id = p_ws_id
    and revoked_at is null
  returning * into family;
  if not found then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  update private.parent_portal_verifications
  set revoked_at = statement_timestamp()
  where partner = p_partner and ws_id = p_ws_id and parent_id = family.parent_id
    and contact_id = family.contact_id and revoked_at is null;
  update private.parent_portal_releases r
  set revoked_at = statement_timestamp()
  from private.parent_portal_verifications v
  where v.id = r.verification_id and v.partner = p_partner and v.ws_id = p_ws_id
    and v.parent_id = family.parent_id and v.contact_id = family.contact_id
    and r.revoked_at is null;
end;
$$;
revoke all on function private.staff_parent_portal_revoke_family(text, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_revoke_family(text,uuid,uuid,uuid) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_revoke_family(text, uuid, uuid, uuid) to service_role;
commit;
