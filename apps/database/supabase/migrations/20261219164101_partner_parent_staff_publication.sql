set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Staff write path for the partner parent portal. Every function is
-- service-only: the web route checks the caller's workspace permissions and
-- passes the authenticated staff id as p_actor. Nothing here enables a
-- partner, and nothing is published unless staff select it for one family.

-- Mirrors the digests that private.read_partner_parent_portal compares, so a
-- release made here is readable there only while the source is unchanged.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_learning_sha256(p_title text, p_grade text)
returns bytea language sql immutable
set search_path = pg_catalog, pg_temp
as $$ select sha256(convert_to(jsonb_build_array(p_title, p_grade)::text, 'UTF8')) $$;

-- tuturuuu: no-grant (internal)
create function private.parent_portal_invoice_sha256(
  p_amount text, p_paid text, p_currency text
) returns bytea language sql immutable
set search_path = pg_catalog, pg_temp
as $$ select sha256(convert_to(jsonb_build_array(p_amount, p_paid, p_currency)::text, 'UTF8')) $$;

-- Verified links of one workspace, with the family's current state.
create function private.staff_parent_portal_families(p_partner text, p_ws_id uuid)
returns table (
  link_id uuid, contact_id uuid, child_name text, parent_name text,
  accepted_at timestamptz, verification_id uuid, verified_at timestamptz,
  revoked_at timestamptz, active_releases bigint
)
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select l.id, l.student_workspace_user_id,
    coalesce(nullif(btrim(c.display_name), ''), nullif(btrim(c.full_name), '')),
    nullif(btrim(u.display_name), ''),
    l.accepted_at, v.id, v.verified_at, v.revoked_at,
    (select count(*) from private.parent_portal_releases r
     where r.verification_id = v.id and r.revoked_at is null)
  from private.parent_portal_partners p
  join public.tulearn_parent_student_links l on l.ws_id = p.ws_id
  join public.workspace_users c on c.id = l.student_workspace_user_id and c.ws_id = l.ws_id
  left join public.users u on u.id = l.parent_user_id
  left join private.parent_portal_verifications v
    on v.link_id = l.id and v.partner = p.partner and v.accepted_at = l.accepted_at
  where p.partner = p_partner and p.ws_id = p_ws_id
    and l.status = 'active' and l.revoked_at is null and l.accepted_at is not null
    and c.archived is false
  order by 3 nulls last, l.id
  limit 200;
$$;

-- Record staff verification of one accepted guardian link. Re-verifying a
-- revoked family restores consent only; earlier releases stay revoked.
create function private.staff_parent_portal_verify(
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

-- Revoke one family's consent and every active release in one transaction.
create function private.staff_parent_portal_revoke_family(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid
) returns void
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_actor is null then
    raise exception 'parent_portal_actor_required' using errcode = '42501';
  end if;
  update private.parent_portal_verifications
  set revoked_at = statement_timestamp()
  where id = p_verification_id and partner = p_partner and ws_id = p_ws_id
    and revoked_at is null;
  if not found then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  update private.parent_portal_releases
  set revoked_at = statement_timestamp()
  where verification_id = p_verification_id and revoked_at is null;
end;
$$;

-- Everything staff could publish for one verified family, with the digest
-- staff must echo back to publish and each item's current release state.
create function private.staff_parent_portal_preview(
  p_partner text, p_ws_id uuid, p_verification_id uuid
) returns table (
  kind text, source_id uuid, title text, grade text, amount text,
  paid_amount text, currency text, digest text, release_id uuid,
  release_state text, published_at timestamptz
)
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  with family as (
    select v.* from private.parent_portal_verifications v
    where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
      and v.revoked_at is null
  ), learning as (
    select 'report'::text as kind, m.id, m.group_id, m.title,
      trim_scale(m.score::numeric)::text as grade, m.review_revision as revision
    from family f join private.external_user_monthly_reports m on m.user_id = f.contact_id
    where m.report_approval_status = 'APPROVED' and m.generation_status = 'ready'
      and m.delivery_status = 'sent' and m.delivered_at is not null
      and m.approved_at <= m.delivered_at
    union all
    select 'attempt', a.id, t.course_id, t.name, trim_scale(a.score::numeric)::text, null
    from family f join public.course_test_attempts a on a.user_id = f.student_id
    join public.course_tests t on t.id = a.test_id
    where t.is_published and t.is_score_published and a.score is not null
      and a.submitted_at is not null
    union all
    select 'metric', m.id, m.group_id, m.name, trim_scale(mark.value::numeric)::text, null
    from family f join public.user_group_metrics m on m.ws_id = f.ws_id
    join public.user_indicators mark on mark.indicator_id = m.id and mark.user_id = f.contact_id
    where mark.value is not null
  ), sources as (
    select x.kind, x.id, x.title, x.grade, null::text as amount, null::text as paid,
      null::text as currency, x.revision,
      case when x.kind = 'report' then null
        else private.parent_portal_learning_sha256(x.title, x.grade) end as sha
    from learning x
    cross join family f
    join public.workspace_user_groups g on g.id = x.group_id and g.ws_id = f.ws_id
    join public.workspace_user_groups_users member
      on member.group_id = g.id and member.user_id = f.contact_id and member.role = 'STUDENT'
    where g.is_course_published and not g.archived and g.is_guest is false
      and nullif(btrim(x.title), '') is not null
    union all
    select 'invoice', i.id, null, null, a.amount, a.paid, a.currency, null,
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
  )
  select s.kind, s.id, s.title, s.grade, s.amount, s.paid, s.currency,
    encode(coalesce(s.sha, sha256(convert_to(s.revision::text, 'UTF8'))), 'hex'),
    r.id,
    case
      when r.id is null then 'unpublished'
      when r.revoked_at is not null then 'revoked'
      when (s.kind = 'report' and r.report_revision is distinct from s.revision)
        or (s.kind <> 'report' and r.source_sha256 is distinct from s.sha) then 'changed'
      else 'published'
    end,
    r.published_at
  from sources s cross join family f
  left join private.parent_portal_releases r on r.verification_id = f.id and (
    (s.kind = 'report' and r.report_id = s.id) or (s.kind = 'attempt' and r.attempt_id = s.id)
    or (s.kind = 'metric' and r.metric_id = s.id) or (s.kind = 'invoice' and r.invoice_id = s.id))
  order by s.kind, s.title nulls last, s.id
  limit 400;
$$;

-- Publish or deliberately re-publish exactly the previewed items for one
-- family. Every item must still match the digest staff saw, or nothing is
-- written.
create function private.staff_parent_portal_publish(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid, p_items jsonb
) returns integer
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  family private.parent_portal_verifications%rowtype;
  item jsonb;
  src record;
  written integer := 0;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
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

  for item in select value from jsonb_array_elements(p_items) loop
    select * into src
    from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id) c
    where c.kind = item->>'kind' and c.source_id::text = lower(item->>'id');
    if not found then
      raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
    end if;
    if src.digest is distinct from lower(item->>'digest') then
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
  return written;
end;
$$;

-- Withdraw one released item from one family.
create function private.staff_parent_portal_revoke_release(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_release_id uuid, p_actor uuid
) returns void
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_actor is null then
    raise exception 'parent_portal_actor_required' using errcode = '42501';
  end if;
  update private.parent_portal_releases r
  set revoked_at = statement_timestamp()
  from private.parent_portal_verifications v
  where r.id = p_release_id and r.verification_id = v.id and v.id = p_verification_id
    and v.partner = p_partner and v.ws_id = p_ws_id and r.revoked_at is null;
  if not found then
    raise exception 'parent_portal_release_unavailable' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function
  private.parent_portal_learning_sha256(text, text),
  private.parent_portal_invoice_sha256(text, text, text),
  private.staff_parent_portal_families(text, uuid),
  private.staff_parent_portal_verify(text, uuid, uuid, uuid),
  private.staff_parent_portal_revoke_family(text, uuid, uuid, uuid),
  private.staff_parent_portal_preview(text, uuid, uuid),
  private.staff_parent_portal_publish(text, uuid, uuid, uuid, jsonb),
  private.staff_parent_portal_revoke_release(text, uuid, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_*(…) review=service-role-parent-portal-staff-write
grant execute on function
  private.staff_parent_portal_families(text, uuid),
  private.staff_parent_portal_verify(text, uuid, uuid, uuid),
  private.staff_parent_portal_revoke_family(text, uuid, uuid, uuid),
  private.staff_parent_portal_preview(text, uuid, uuid),
  private.staff_parent_portal_publish(text, uuid, uuid, uuid, jsonb),
  private.staff_parent_portal_revoke_release(text, uuid, uuid, uuid, uuid)
  to service_role;
