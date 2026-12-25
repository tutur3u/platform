set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- What an invoice is for, in the words of the printed invoice: description,
-- lines, discount, rounding and the center's own name and address. The
-- internal note, the wallet and the staff member who made it are left out.
-- Guest and unpublished groups are never named to a family. An archived class
-- is: a family may pay for, or look back at, a class that has ended.
-- paidAt is set only once nothing is left to pay, which makes it a receipt.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_invoice_details(p_invoice_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
  with invoice as (
    select i.*, i.price::numeric + i.total_diff::numeric as amount
    from public.finance_invoices i where i.id = p_invoice_id
  ), lines as (
    select nullif(btrim(p.product_name), '') as name, nullif(btrim(p.product_unit), '') as unit,
      p.amount as quantity, p.price::numeric as price, p.price::numeric * p.amount as total,
      p.created_at
    from public.finance_invoice_products p where p.invoice_id = p_invoice_id
  ), brand as (
    select c.id, nullif(btrim(c.value), '') as value
    from invoice i join public.workspace_configs c on c.ws_id = i.ws_id
    where c.id in ('BRAND_NAME', 'BRAND_LOCATION', 'BRAND_PHONE_NUMBER')
  )
  select jsonb_build_object(
    'reference', i.id,
    'description', nullif(btrim(left(i.notice, 2000)), ''),
    'issuedAt', i.created_at,
    'paidAt', case when i.amount > 0 and i.paid_amount::numeric >= i.amount
      then coalesce(i.completed_at, (select t.taken_at from public.wallet_transactions t
        where t.id = i.transaction_id)) end,
    'months', coalesce((select jsonb_agg(m order by m)
      from (select distinct m from unnest(i.subscription_months) m where m is not null
        order by m limit 24) x), '[]'::jsonb),
    'classes', coalesce((select jsonb_agg(g.name order by g.name)
      from (select g.name from public.finance_invoice_user_groups l
        join public.workspace_user_groups g on g.id = l.user_group_id and g.ws_id = i.ws_id
        where l.invoice_id = i.id and g.is_guest is false and g.is_course_published
        order by g.name limit 20) g), '[]'::jsonb),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('name', l.name, 'unit', l.unit,
        'quantity', l.quantity::text, 'price', trim_scale(l.price)::text,
        'total', trim_scale(l.total)::text) order by l.created_at, l.name, l.price, l.unit, l.quantity)
      from (select * from lines order by created_at, name, price, unit, quantity limit 100) l), '[]'::jsonb),
    -- As the printed invoice works it out: lines less the saved net price.
    'discount', trim_scale(greatest(
      coalesce((select sum(l.total) from lines l), 0) - i.price::numeric, 0))::text,
    'rounding', trim_scale(i.total_diff::numeric)::text,
    'center', jsonb_build_object(
      'name', (select value from brand where id = 'BRAND_NAME'),
      'address', (select value from brand where id = 'BRAND_LOCATION'),
      'phone', (select value from brand where id = 'BRAND_PHONE_NUMBER')))
  from invoice i
$$;

-- The details one family reads with one shared invoice, as staff saw them when
-- they shared it. Later edits stay with staff until the invoice is shared again.
create table private.parent_portal_invoice_copies (
  release_id uuid primary key
    references private.parent_portal_releases(id) on delete cascade,
  details jsonb not null check (jsonb_typeof(details) = 'object'),
  saved_at timestamptz not null default statement_timestamp()
);
alter table private.parent_portal_invoice_copies enable row level security;
revoke all on table private.parent_portal_invoice_copies
  from public, anon, authenticated, service_role;

-- Withdrawing an item deletes every copy a family read with it.
-- tuturuuu: no-grant (internal)
create function private.parent_portal_drop_copies()
returns trigger
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  delete from private.parent_portal_report_records where release_id = new.id;
  delete from private.parent_portal_shared_comments where release_id = new.id;
  delete from private.parent_portal_invoice_copies where release_id = new.id;
  return null;
end;
$$;
create trigger parent_portal_drop_copies
  after update of revoked_at on private.parent_portal_releases
  for each row when (new.revoked_at is not null)
  execute function private.parent_portal_drop_copies();

-- One invoice the guardian can read now. Access and amounts come from
-- read_partner_parent_portal, so a withdrawn or changed invoice is not found.
-- The rest comes from the shared copy; an invoice shared without one shows only
-- its number and date.
create function private.read_partner_parent_invoice(
  p_partner text, p_parent_id uuid, p_child_id uuid, p_invoice_id uuid
) returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
  with portal as materialized (
    select private.read_partner_parent_portal(p_partner, p_parent_id, p_child_id) as body
  )
  select case when p_child_id is null or p_invoice_id is null
      or portal.body -> 'child' = 'null'::jsonb then jsonb_build_object('child', null)
    else jsonb_build_object('child', portal.body -> 'child', 'invoice', (
      select item || coalesce(c.details, jsonb_build_object(
        'reference', i.id, 'description', null, 'issuedAt', i.created_at, 'paidAt', null,
        'months', '[]'::jsonb, 'classes', '[]'::jsonb, 'lines', '[]'::jsonb,
        'discount', '0', 'rounding', '0',
        'center', '{"name": null, "address": null, "phone": null}'::jsonb))
      from jsonb_array_elements(portal.body -> 'invoices') item
      join private.parent_portal_releases r on r.id = (item ->> 'id')::uuid
      join public.finance_invoices i on i.id = r.invoice_id
      left join private.parent_portal_invoice_copies c on c.release_id = r.id
      where r.id = p_invoice_id))
    end
  from portal
$$;

-- One invoice for staff: 'current' and its digest are what sharing it now would
-- save, 'shared' is what the family reads. 'shared' is null while the family
-- cannot read the invoice, or when it was shared without details.
create function private.staff_parent_portal_invoice(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_invoice_id uuid
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  item record;
  built jsonb;
begin
  if private.parent_portal_partner_state(p_partner, p_ws_id) = 'disabled' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  select p.release_id, p.release_state = 'published' as shared into item
  from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id) p
  where p.kind = 'invoice' and p.source_id = p_invoice_id
    and p.release_state <> 'unavailable';
  if not found then
    raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
  end if;
  built := private.parent_portal_invoice_details(p_invoice_id);
  return jsonb_build_object('current', built,
    'digest', private.parent_portal_records_digest(built),
    'shared', (select c.details from private.parent_portal_invoice_copies c
      where item.shared and c.release_id = item.release_id));
end;
$$;

-- What each shared test, mark and invoice of one family carries beyond its
-- preview row, by release ID: the comment that guardian reads, and whether the
-- invoice details they read are 'current', 'edited' since, or 'missing'. A new
-- address or phone number of the center does not mark every invoice as edited.
create function private.staff_parent_portal_shared_copies(
  p_partner text, p_ws_id uuid, p_verification_id uuid,
  p_include_scores boolean, p_include_invoices boolean
) returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(jsonb_object_agg(r.id, case when r.invoice_id is null
      then jsonb_build_object('comment', s.comment)
      else jsonb_build_object('details', case when c.details is null then 'missing'
        when c.details - 'center' = private.parent_portal_invoice_details(r.invoice_id) - 'center' then 'current'
        else 'edited' end) end), '{}'::jsonb)
  from private.parent_portal_verifications v
  join private.parent_portal_releases r on r.verification_id = v.id and r.revoked_at is null
  left join private.parent_portal_shared_comments s on s.release_id = r.id
  left join private.parent_portal_invoice_copies c on c.release_id = r.id
  where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
    and v.revoked_at is null
    and private.parent_portal_partner_state(p_partner, p_ws_id) not in ('disabled', 'missing')
    and ((p_include_scores and s.release_id is not null)
      or (p_include_invoices and r.invoice_id is not null))
$$;

-- Publish the listed items. A report may carry 'recordsDigest' and an invoice
-- 'detailsDigest', the digest of what staff previewed with it. That content is
-- rebuilt here, must match, and is saved with the release; without a digest the
-- item is published without it. An invoice the family already reads is published
-- again only when its details differ from the family's copy. The web route sets
-- 'includeScores', 'includePosts' and 'includeAttendance' from the caller's
-- permissions.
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
  released uuid;
  copied jsonb;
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
    select it.ord, it.value ->> 'digest' as want,
      lower(it.value ->> 'recordsDigest') as want_records,
      lower(it.value ->> 'detailsDigest') as want_details,
      coalesce((it.value ->> 'includeScores')::boolean, false) as scores,
      coalesce((it.value ->> 'includePosts')::boolean, false) as posts,
      coalesce((it.value ->> 'includeAttendance')::boolean, false) as attendance,
      c.kind, c.source_id, c.digest, c.release_id, c.release_state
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

revoke all on function
  private.parent_portal_invoice_details(uuid),
  private.read_partner_parent_invoice(text, uuid, uuid, uuid),
  private.parent_portal_drop_copies(),
  private.staff_parent_portal_invoice(text, uuid, uuid, uuid),
  private.staff_parent_portal_shared_copies(text, uuid, uuid, boolean, boolean),
  private.staff_parent_portal_publish(text, uuid, uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.read_partner_parent_invoice(text,uuid,uuid,uuid) review=service-role-parent-portal-guardian-read
grant execute on function private.read_partner_parent_invoice(text, uuid, uuid, uuid) to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_invoice(text,uuid,uuid,uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_invoice(text, uuid, uuid, uuid) to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_shared_copies(text,uuid,uuid,boolean,boolean) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_shared_copies(text, uuid, uuid, boolean, boolean) to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_publish(text,uuid,uuid,uuid,jsonb) review=service-role-parent-portal-staff-write
grant execute on function
  private.staff_parent_portal_publish(text, uuid, uuid, uuid, jsonb)
  to service_role;
