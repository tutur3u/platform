-- Staff choose what each parent is called in the parent portal. The name on the
-- parent's own Tuturuuu account is never changed.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

-- Names for connected accounts. A parent staff invited also has a name on their
-- record; this one covers links made another way, such as in Learn.
create table private.parent_portal_parent_names (
  partner text not null,
  ws_id uuid not null,
  parent_id uuid not null references public.users(id) on update cascade on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  updated_by uuid not null,
  updated_at timestamptz not null default statement_timestamp(),
  primary key (ws_id, partner, parent_id),
  foreign key (ws_id, partner) references private.parent_portal_partners(ws_id, partner)
    on delete cascade
);
create index parent_portal_parent_names_parent on private.parent_portal_parent_names(parent_id);
alter table private.parent_portal_parent_names enable row level security;
revoke all on table private.parent_portal_parent_names from public, anon, authenticated, service_role;

-- The center keeps no name for an account that is connected to none of its students.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_forget_parent_name() returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  delete from private.parent_portal_parent_names n
  where n.ws_id = old.ws_id and n.parent_id = old.parent_user_id
    and not exists (select 1 from public.tulearn_parent_student_links l
      where l.ws_id = old.ws_id and l.parent_user_id = old.parent_user_id and l.status = 'active');
  return null;
end;
$$;
revoke all on function private.parent_portal_forget_parent_name()
  from public, anon, authenticated, service_role;
create trigger parent_portal_forget_parent_name
  after delete or update of status on public.tulearn_parent_student_links
  for each row execute function private.parent_portal_forget_parent_name();

-- What staff call this parent: the name on the student's record, then the name
-- for the account, then the one the parent chose in Tuturuuu.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_parent_name(
  p_partner text, p_ws_id uuid, p_parent_id uuid, p_contact_id uuid
) returns text
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(
    (select g.name from private.parent_portal_guardians g
      join public.tulearn_parent_invites i on i.id = g.invite_id
      where g.partner = p_partner and g.ws_id = p_ws_id and g.contact_id = p_contact_id
        and g.removed_at is null and i.status = 'accepted' and i.parent_user_id = p_parent_id
      order by g.created_at desc, g.id limit 1),
    (select n.name from private.parent_portal_parent_names n
      where n.partner = p_partner and n.ws_id = p_ws_id and n.parent_id = p_parent_id),
    (select nullif(btrim(u.display_name), '') from public.users u where u.id = p_parent_id));
$$;
revoke all on function private.parent_portal_parent_name(text, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

-- Renames a parent for every student they have in this workspace.
create function private.staff_parent_portal_rename_parent(
  p_partner text, p_ws_id uuid, p_actor uuid, p_guardian_id uuid, p_link_id uuid, p_name text
) returns void
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  known record;
  clean_name text := btrim(coalesce(p_name, ''));
  account uuid;
begin
  if p_actor is null then
    raise exception 'parent_portal_actor_required' using errcode = '42501';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) <> 'ready' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  if num_nonnulls(p_guardian_id, p_link_id) <> 1 or char_length(clean_name) not between 1 and 120 then
    raise exception 'parent_portal_guardian_invalid' using errcode = '22023';
  end if;
  perform private.parent_portal_lock_guardian(p_partner, p_ws_id, p_guardian_id);
  select * into known from private.parent_portal_guardian_states(p_partner, p_ws_id) s
  where case when p_guardian_id is not null then s.guardian_id = p_guardian_id
    else s.guardian_id is null and s.link_id = p_link_id end;
  if not found then
    raise exception 'parent_portal_guardian_missing' using errcode = 'P0002';
  end if;
  -- A parent invited for one child may already be connected to another.
  select l.parent_user_id into account
  from public.tulearn_parent_student_links l
  join public.users u on u.id = l.parent_user_id
  left join auth.users a on a.id = l.parent_user_id
  where l.ws_id = p_ws_id and l.status = 'active'
    and (l.id = known.link_id or (known.link_id is null and lower(btrim(a.email)) = known.email))
  order by l.created_at desc limit 1;
  if account is null and p_guardian_id is null then
    raise exception 'parent_portal_guardian_missing' using errcode = 'P0002';
  end if;
  if account is not null then
    insert into private.parent_portal_parent_names (partner, ws_id, parent_id, name, updated_by)
    values (p_partner, p_ws_id, account, clean_name, p_actor)
    on conflict (ws_id, partner, parent_id) do update
    set name = excluded.name, updated_by = excluded.updated_by, updated_at = statement_timestamp();
  end if;
  update private.parent_portal_guardians g
  set name = clean_name, updated_by = p_actor, updated_at = statement_timestamp()
  where g.partner = p_partner and g.ws_id = p_ws_id and g.removed_at is null
    and (g.id = p_guardian_id or g.email = known.email or exists (
      select 1 from public.tulearn_parent_invites i
      where i.id = g.invite_id and i.status = 'accepted' and i.parent_user_id = account));
end;
$$;
revoke all on function private.staff_parent_portal_rename_parent(text, uuid, uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_rename_parent(text,uuid,uuid,uuid,uuid,text) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_rename_parent(text, uuid, uuid, uuid, uuid, text) to service_role;

-- A parent linked outside the list shows the email of their own account.
-- tuturuuu: no-grant (internal)
CREATE OR REPLACE FUNCTION private.parent_portal_guardian_states(p_partner text, p_ws_id uuid)
 RETURNS TABLE(guardian_id uuid, contact_id uuid, name text, email text, status text, link_id uuid, link_active boolean, verification_id uuid, verified_at timestamp with time zone, invited_at timestamp with time zone, expires_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  with recorded as materialized (
    select g.id, g.contact_id, g.name, g.email, i.status as invite, i.created_at as invited_at,
      i.expires_at, l.id as link_id
    from private.parent_portal_guardians g
    left join public.tulearn_parent_invites i on i.id = g.invite_id
    left join lateral (
      select x.id from public.tulearn_parent_student_links x
      where i.status = 'accepted' and x.ws_id = g.ws_id
        and x.student_workspace_user_id = g.contact_id
        and x.parent_user_id = i.parent_user_id and x.accepted_at is not null
        and (x.status = 'active' or x.id <> all(g.past_links))
      order by x.status = 'active' desc, private.parent_portal_main_link(p_partner, x.id) desc,
        x.created_at desc limit 1
    ) l on true
    where g.partner = p_partner and g.ws_id = p_ws_id and g.removed_at is null
  ), everyone as (
    select * from recorded
    union all
    -- Links made another way, while they work or until staff handle a deleted account.
    select null, l.student_workspace_user_id,
      private.parent_portal_parent_name(p_partner, p_ws_id, l.parent_user_id, l.student_workspace_user_id),
      lower(nullif(btrim(u.email), '')),
      null, null, null, l.id
    from public.tulearn_parent_student_links l
    left join auth.users u on u.id = l.parent_user_id
    where l.ws_id = p_ws_id and l.accepted_at is not null
      and (l.status = 'active'
        or not exists (select 1 from auth.users a where a.id = l.parent_user_id))
      and private.parent_portal_main_link(p_partner, l.id)
      -- A Learn link of a parent already listed adds nothing here.
      and not exists (
        select 1 from recorded r
        left join public.tulearn_parent_student_links same on same.id = r.link_id
        where r.link_id = l.id or (same.status = 'active' and same.ws_id = l.ws_id
          and same.parent_user_id = l.parent_user_id
          and same.student_workspace_user_id = l.student_workspace_user_id)
      )
      and (l.status = 'active' or not exists (
        select 1 from private.parent_portal_guardians g
        where g.partner = p_partner and g.ws_id = p_ws_id
          and g.contact_id = l.student_workspace_user_id and l.id = any(g.past_links)
      ))
  )
  select e.id, e.contact_id, e.name, e.email,
    case
      when l.id is not null then case
        when not exists (select 1 from auth.users a where a.id = l.parent_user_id)
          then 'account_deleted'
        when l.status <> 'active' or v.revoked_at is not null then 'stopped'
        when not private.parent_portal_link_ready(p_ws_id, l.id) then 'unavailable'
        when v.id is null then 'to_verify'
        else 'verified' end
      when e.invite = 'pending' and e.expires_at > statement_timestamp() then 'invited'
      when e.invite in ('pending', 'expired', 'accepted') then 'expired'
      else 'cancelled'
    end,
    l.id, coalesce(l.status = 'active', false), case when v.revoked_at is null then v.id end,
    v.verified_at, e.invited_at, e.expires_at
  from everyone e
  left join public.tulearn_parent_student_links l on l.id = e.link_id
  left join private.parent_portal_verifications v on v.link_id = l.id
    and v.partner = p_partner and v.accepted_at = l.accepted_at;
$function$;
revoke all on function private.parent_portal_guardian_states(text, uuid)
  from public, anon, authenticated, service_role;

-- The other staff pages name a parent the same way.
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
      private.parent_portal_parent_name(p_partner, p_ws_id, l.parent_user_id, l.student_workspace_user_id) as pname,
      v.id as vid, v.verified_at as vat, v.revoked_at as rat
    from private.parent_portal_partners p
    join public.tulearn_parent_student_links l on l.ws_id = p.ws_id
    join public.workspace_users c on c.id = l.student_workspace_user_id and c.ws_id = l.ws_id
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

CREATE OR REPLACE FUNCTION private.staff_parent_portal_message_people(p_partner text, p_ws_id uuid, p_announcement_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
      select l.id, l.parent_user_id as parent_id,
        private.parent_portal_parent_name(p_partner, p_ws_id, l.parent_user_id, l.student_workspace_user_id) as parent_name,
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
$function$;
revoke all on function private.staff_parent_portal_message_people(text, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_message_people(text,uuid,uuid) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_message_people(text, uuid, uuid) to service_role;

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
        l.parent_user_id as parent_id,
        private.parent_portal_parent_name(p_partner, p_ws_id, l.parent_user_id, l.contact_id) as parent_name,
        v.id as verification_id, v.revoked_at, v.student_id,
        case when v.revoked_at is null then v.id end as active_id,
        l.id is not null and private.parent_portal_link_ready(p_ws_id, l.id) as eligible
      from pupils p
      left join links l on l.contact_id = p.id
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

CREATE OR REPLACE FUNCTION private.staff_parent_portal_targets(p_partner text, p_ws_id uuid, p_items jsonb, p_actor uuid, p_group_ids uuid[] DEFAULT NULL::uuid[], p_include_posts boolean DEFAULT false, p_include_attendance boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
        v.parent_id, v.student_id,
        private.parent_portal_parent_name(p_partner, p_ws_id, l.parent_user_id, l.student_workspace_user_id) as parent_name,
        private.parent_portal_link_ready(p_ws_id, l.id) as eligible
      from public.tulearn_parent_student_links l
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
$function$;
revoke all on function private.staff_parent_portal_targets(text, uuid, jsonb, uuid, uuid[], boolean, boolean)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_targets(text,uuid,jsonb,uuid,uuid[],boolean,boolean) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_targets(text, uuid, jsonb, uuid, uuid[], boolean, boolean) to service_role;

commit;
