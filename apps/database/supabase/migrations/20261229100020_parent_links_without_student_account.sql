-- A parent can be linked to a student who has no account of their own. The link
-- then names the student's contact and leaves the account empty. Tests a student
-- takes with an account stay limited to links that name that account.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

alter table public.tulearn_parent_student_links
  alter column student_platform_user_id drop not null;
alter table private.parent_portal_verifications
  alter column student_id drop not null;
-- Links made in Learn open the student's coursework as soon as the parent
-- accepts. Links from the parent portal never do: their parents read only what
-- staff send, after staff verify them. One parent can hold one of each.
alter table public.tulearn_parent_invites
  add column learn_access boolean not null default true;
alter table public.tulearn_parent_student_links
  add column learn_access boolean not null default true;
drop index public.tulearn_parent_student_links_active_key;
create unique index tulearn_parent_student_links_active_key
  on public.tulearn_parent_student_links (ws_id, parent_user_id, student_workspace_user_id, learn_access)
  where status = 'active';
-- Parents and students read what names them, and members with "Manage users"
-- read Learn invites and links. Staff read those of the parent portal only
-- through the portal. Apply after 20261229100012: if it ran later, it would
-- replace both rules.
alter policy "Users can view own Tulearn invites" on public.tulearn_parent_invites
  using (
    (select auth.uid()) = parent_user_id
    or (learn_access and public.has_workspace_permission(ws_id, (select auth.uid()), 'manage_users'))
  );
alter policy "Parents and linked students can view Tulearn links" on public.tulearn_parent_student_links
  using (
    (select auth.uid()) = parent_user_id
    or (select auth.uid()) = student_platform_user_id
    or (learn_access and public.has_workspace_permission(ws_id, (select auth.uid()), 'manage_users'))
  );

-- Whether a link still names the right student: the contact alone, or the one
-- account of the contact, connected before the parent accepted.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_student_bound(
  p_ws_id uuid, p_contact_id uuid, p_student_id uuid, p_accepted_at timestamptz
) returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select p_student_id is null or (
    exists (
      select 1 from public.workspace_user_linked_users a
      where a.ws_id = p_ws_id and a.virtual_user_id = p_contact_id
        and a.platform_user_id = p_student_id and a.created_at <= p_accepted_at
    ) and not exists (
      select 1 from public.workspace_user_linked_users other_binding
      where other_binding.ws_id = p_ws_id and other_binding.virtual_user_id = p_contact_id
        and other_binding.platform_user_id <> p_student_id
    )
  );
$$;
revoke all on function private.parent_portal_student_bound(uuid, uuid, uuid, timestamptz)
  from public, anon, authenticated, service_role;

-- Whether this staff member is the student or one of the student's parents, so
-- somebody else has to decide who reads about this student.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_own_family(p_ws_id uuid, p_contact_id uuid, p_actor uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1 from public.workspace_user_linked_users a
    where a.ws_id = p_ws_id and a.virtual_user_id = p_contact_id and a.platform_user_id = p_actor
  ) or exists (
    select 1 from public.tulearn_parent_student_links l
    where l.ws_id = p_ws_id and l.student_workspace_user_id = p_contact_id
      and p_actor in (l.parent_user_id, l.student_platform_user_id) and l.accepted_at is not null
  );
$$;
revoke all on function private.parent_portal_own_family(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
CREATE OR REPLACE FUNCTION private.parent_portal_link_ready(p_ws_id uuid, p_link_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  select exists (
    select 1
    from public.tulearn_parent_student_links l
    join public.workspace_users c
      on c.id = l.student_workspace_user_id and c.ws_id = l.ws_id
    where l.id = p_link_id and l.ws_id = p_ws_id
      and l.status = 'active' and l.revoked_at is null and l.accepted_at is not null
      and private.parent_portal_student_bound(l.ws_id, l.student_workspace_user_id,
        l.student_platform_user_id, l.accepted_at)
      and not exists (
        select 1 from public.workspace_user_linked_users a
        where a.ws_id = l.ws_id and a.virtual_user_id = l.student_workspace_user_id
          and a.platform_user_id = l.parent_user_id
      )
      and c.archived is false
      and (c.archived_until is null or c.archived_until <= statement_timestamp())
      and not exists (
        select 1 from public.user_suspensions s
        where s.user_id = l.parent_user_id and s.lifted_at is null
          and (s.expires_at is null or s.expires_at > statement_timestamp())
      )
  );
$function$;
revoke all on function private.parent_portal_link_ready(uuid, uuid)
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
CREATE OR REPLACE FUNCTION private.parent_portal_family_ready(p_verification_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  select exists (
    select 1
    from private.parent_portal_verifications v
    join public.tulearn_parent_student_links l
      on l.id = v.link_id and l.ws_id = v.ws_id and l.parent_user_id = v.parent_id
      and l.student_workspace_user_id = v.contact_id
      and l.student_platform_user_id is not distinct from v.student_id and l.accepted_at = v.accepted_at
    where v.id = p_verification_id and v.revoked_at is null
      and v.verified_at <= statement_timestamp()
      and private.parent_portal_link_ready(v.ws_id, l.id)
  );
$function$;
revoke all on function private.parent_portal_family_ready(uuid)
  from public, anon, authenticated, service_role;

-- A parent can hold a Learn link and a portal link to the same student. Staff
-- work with one of them: an active link first, then the one the parent reads
-- through, then one that can work, then the portal link, then the newest.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_main_link(p_partner text, p_link_id uuid) returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  with same as (
    select o.id, o.ws_id, o.status = 'active' as active, not o.learn_access as portal, o.created_at
    from public.tulearn_parent_student_links l
    join public.tulearn_parent_student_links o on o.ws_id = l.ws_id
      and o.parent_user_id = l.parent_user_id
      and o.student_workspace_user_id = l.student_workspace_user_id
    where l.id = p_link_id and o.accepted_at is not null
  )
  select case when (select count(*) from same) < 2 then true else p_link_id = (
    select s.id from same s
    order by s.active desc, exists (
        select 1 from private.parent_portal_verifications v
        where v.link_id = s.id and v.partner = p_partner and v.revoked_at is null
          and private.parent_portal_family_ready(v.id)
      ) desc, private.parent_portal_link_ready(s.ws_id, s.id) desc, s.portal desc, s.created_at desc, s.id
    limit 1
  ) end;
$$;
revoke all on function private.parent_portal_main_link(text, uuid)
  from public, anon, authenticated, service_role;

-- Staff cannot verify anyone for a student of their own family, and a parent
-- has one live verification per student whichever link it uses.
CREATE OR REPLACE FUNCTION private.staff_parent_portal_verify(p_partner text, p_ws_id uuid, p_link_id uuid, p_actor uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  if p_actor is null
     or exists (
       select 1 from public.workspace_user_linked_users a
       where a.ws_id = p_ws_id and a.virtual_user_id = link.student_workspace_user_id
         and a.platform_user_id = link.parent_user_id
     )
     or private.parent_portal_own_family(p_ws_id, link.student_workspace_user_id, p_actor) then
    raise exception 'parent_portal_self_verification' using errcode = '42501';
  end if;
  if link.student_platform_user_id is not null and not exists (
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

  -- Two links of one parent wait for each other here.
  perform pg_advisory_xact_lock(hashtextextended(
    'parent_portal_verify:' || link.parent_user_id || ':' || link.student_workspace_user_id, 0));
  -- The other call may have started later and finished first, so its time is not
  -- compared.
  if exists (
    select 1 from private.parent_portal_verifications v
    join public.tulearn_parent_student_links o on o.id = v.link_id and o.accepted_at = v.accepted_at
    where v.partner = p_partner and v.ws_id = p_ws_id and v.parent_id = link.parent_user_id
      and v.contact_id = link.student_workspace_user_id and v.link_id <> link.id
      and v.revoked_at is null and private.parent_portal_link_ready(p_ws_id, o.id)
  ) then
    raise exception 'parent_portal_already_verified' using errcode = '23505';
  end if;
  -- One that no longer works ends, so it cannot come back beside this one.
  with ended as (
    update private.parent_portal_verifications v set revoked_at = statement_timestamp()
    where v.partner = p_partner and v.ws_id = p_ws_id and v.parent_id = link.parent_user_id
      and v.contact_id = link.student_workspace_user_id and v.link_id <> link.id
      and v.revoked_at is null
    returning v.id
  )
  update private.parent_portal_releases r set revoked_at = statement_timestamp()
  from ended where r.verification_id = ended.id and r.revoked_at is null;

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
$function$;
revoke all on function private.staff_parent_portal_verify(text, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_verify(text,uuid,uuid,uuid) review=service-role-parent-portal-accounts
grant execute on function private.staff_parent_portal_verify(text, uuid, uuid, uuid) to service_role;

-- What a parent reads. Runs as the service role, so the account check is inline.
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
      and l.student_platform_user_id is not distinct from v.student_id
      and l.accepted_at = v.accepted_at
    join public.workspace_users c on c.id = v.contact_id and c.ws_id = v.ws_id
    where v.parent_id = p_parent_id and v.revoked_at is null
      and v.verified_at <= statement_timestamp()
      and not exists (
        select 1 from public.workspace_user_linked_users a
        where a.ws_id = v.ws_id and a.virtual_user_id = v.contact_id
          and a.platform_user_id = v.parent_id
      )
      -- A link pinned to the student's account holds only while that is the
      -- contact's one account. A link to the contact alone has none to compare.
      and (v.student_id is null or (
        exists (
          select 1 from public.workspace_user_linked_users a
          where a.ws_id = v.ws_id and a.virtual_user_id = v.contact_id
            and a.platform_user_id = v.student_id and a.created_at <= v.accepted_at
        ) and not exists (
          select 1 from public.workspace_user_linked_users other_binding
          where other_binding.ws_id = v.ws_id and other_binding.virtual_user_id = v.contact_id
            and other_binding.platform_user_id <> v.student_id
        )
      ))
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
      and r.published_by <> p_parent_id
      and r.published_by is distinct from c.student_id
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
-- tuturuuu: reviewed(function-grant): private.read_partner_parent_portal(text,uuid,uuid) review=service-role-parent-portal-accounts
grant execute on function private.read_partner_parent_portal(text, uuid, uuid) to service_role;

CREATE OR REPLACE FUNCTION private.read_partner_parent_daily(p_partner text, p_parent_id uuid, p_child_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET "TimeZone" TO 'UTC'
AS $function$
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
      and r.published_by <> v.parent_id
      and r.published_by is distinct from v.student_id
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
$function$;
revoke all on function private.read_partner_parent_daily(text, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.read_partner_parent_daily(text,uuid,uuid) review=service-role-parent-portal-accounts
grant execute on function private.read_partner_parent_daily(text, uuid, uuid) to service_role;

-- Accepts an invite from the parent portal and links the parent, in one step.
-- Answers null when the invite is not theirs to use. Opening it again answers
-- with the link while it works, and never brings back one that was ended.
create function private.accept_parent_portal_invite(p_ws_id uuid, p_token_hash text, p_parent_id uuid)
returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  invite public.tulearn_parent_invites%rowtype;
  link public.tulearn_parent_student_links%rowtype;
  confirmed_email text;
begin
  -- Account deletion takes the account lock before closing invitations.
  select lower(btrim(u.email)) into confirmed_email from auth.users u
  where u.id = p_parent_id and u.email_confirmed_at is not null
  for share;
  if nullif(confirmed_email, '') is null then
    return null;
  end if;
  select * into invite from public.tulearn_parent_invites i
  where i.ws_id = p_ws_id and i.token_hash = p_token_hash and not i.learn_access
  for update;
  if not found or confirmed_email is distinct from lower(btrim(invite.parent_email)) or exists (
    select 1 from public.workspace_user_linked_users a
    where a.ws_id = p_ws_id and a.virtual_user_id = invite.student_workspace_user_id
      and a.platform_user_id = p_parent_id
  ) then
    return null;
  end if;
  -- A Learn link of the same parent serves both, so staff verify them once.
  select * into link from public.tulearn_parent_student_links l
  where l.ws_id = p_ws_id and l.parent_user_id = p_parent_id
    and l.student_workspace_user_id = invite.student_workspace_user_id and l.status = 'active'
  order by l.learn_access limit 1 for update;
  if invite.status = 'accepted' and invite.parent_user_id = p_parent_id and link.id is not null then
    return to_jsonb(link);
  end if;
  if invite.status <> 'pending' or invite.expires_at <= statement_timestamp() then
    return null;
  end if;
  update public.tulearn_parent_invites
  set status = 'accepted', parent_user_id = p_parent_id, accepted_at = statement_timestamp(),
    updated_at = statement_timestamp()
  where id = invite.id;
  if link.id is null then
    insert into public.tulearn_parent_student_links (
      ws_id, parent_user_id, student_workspace_user_id, student_platform_user_id,
      status, created_by, accepted_at, learn_access
    ) values (
      p_ws_id, p_parent_id, invite.student_workspace_user_id,
      (select min(a.platform_user_id::text)::uuid from public.workspace_user_linked_users a
       where a.ws_id = p_ws_id and a.virtual_user_id = invite.student_workspace_user_id
       having count(*) = 1),
      'active', invite.invited_by, statement_timestamp(), false
    ) returning * into link;
  end if;
  return to_jsonb(link);
end;
$$;
revoke all on function private.accept_parent_portal_invite(uuid, text, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.accept_parent_portal_invite(uuid,text,uuid) review=service-role-parent-portal-accounts
grant execute on function private.accept_parent_portal_invite(uuid, text, uuid) to service_role;

commit;
