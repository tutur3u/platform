set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- What an invoice is for, in the words of the printed invoice: description,
-- lines, discount, rounding and the center's own name and address. The
-- internal note, the wallet and the staff member who made it are left out.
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
        where l.invoice_id = i.id order by g.name limit 20) g), '[]'::jsonb),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('name', l.name, 'unit', l.unit,
        'quantity', l.quantity::text, 'price', trim_scale(l.price)::text,
        'total', trim_scale(l.total)::text) order by l.created_at, l.name, l.price)
      from (select * from lines order by created_at, name, price limit 100) l), '[]'::jsonb),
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

-- One invoice the guardian can read now. Access and amounts come from
-- read_partner_parent_portal, so a withdrawn or changed invoice is not found.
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
      select item || private.parent_portal_invoice_details(r.invoice_id)
      from jsonb_array_elements(portal.body -> 'invoices') item
      join private.parent_portal_releases r on r.id = (item ->> 'id')::uuid
      where r.id = p_invoice_id))
    end
  from portal
$$;

-- The same details for staff, before or after the invoice is shared.
create function private.staff_parent_portal_invoice(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_invoice_id uuid
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if private.parent_portal_partner_state(p_partner, p_ws_id) = 'disabled' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  if not exists (
    select 1 from private.parent_portal_verifications v
    join public.finance_invoices i on i.ws_id = v.ws_id and i.customer_id = v.contact_id
    where v.id = p_verification_id and v.partner = p_partner and v.ws_id = p_ws_id
      and v.revoked_at is null and i.id = p_invoice_id
  ) then
    raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
  end if;
  return private.parent_portal_invoice_details(p_invoice_id);
end;
$$;

revoke all on function
  private.parent_portal_invoice_details(uuid),
  private.read_partner_parent_invoice(text, uuid, uuid, uuid),
  private.staff_parent_portal_invoice(text, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.read_partner_parent_invoice(text,uuid,uuid,uuid) review=service-role-parent-portal-guardian-read
grant execute on function private.read_partner_parent_invoice(text, uuid, uuid, uuid) to service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_invoice(text,uuid,uuid,uuid) review=service-role-parent-portal-staff-preview
grant execute on function private.staff_parent_portal_invoice(text, uuid, uuid, uuid) to service_role;
